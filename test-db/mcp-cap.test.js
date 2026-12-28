// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-206: Claude connects through Apostrophe's own MCP server, and every
// connection acts as a contributor (modules/@apostrophecms/mcp, ADR 0004).
// These tests talk to the real route with a real MCP client, as the person
// who connected, and check what the connection can read and write.
//
// Each assertion must fail without the cap: run with MCP_TEST_CAP_OFF=1 and the
// "capped" tests go red, as they did when this was written.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');

const CAP_ON = process.env.MCP_TEST_CAP_OFF !== '1';
const KEY = 'a-test-key-that-is-at-least-32-characters-long';
// A 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const app = {
  apos: null,
  system: null,
  users: {}
};
const clients = [];

// The OAuth token check, answered from `app.users`: a token is the name of a user.
// Everything after it, the cap included, is the real code.
function stubOauth(apos) {
  apos.modules['@apostrophecms/oauth'].verifyAccessToken = async token => {
    const user = app.users[token];
    return user && {
      user,
      connectionId: `test:${token}`,
      clientId: 'test',
      clientName: 'Test client',
      clientHost: null,
      redirectTo: null,
      scope: 'content'
    };
  };
}

async function boot({ publishMcp = false, extra = {} } = {}) {
  const apos = await start({
    'church-roles': {},
    'event-office': {},
    '@apostrophecms/mcp': {
      enabled: true,
      options: {
        contributorCap: CAP_ON,
        apiKeys: {
          [KEY]: {
            username: 'office-key',
            role: 'admin'
          }
        }
      }
    },
    '@apostrophecms/harness': { options: { publishMcp } },
    ...extra
  }, { baseUrl: 'http://localhost:3000' });
  stubOauth(apos);
  return apos;
}

async function connect(apos, token) {
  const port = apos.modules['@apostrophecms/express'].server.address().port;
  const client = new Client({
    name: 'test',
    version: '1'
  });
  await client.connect(new StreamableHTTPClientTransport(
    new URL(`http://[::1]:${port}/api/v1/@apostrophecms/mcp`),
    { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
  ));
  clients.push(client);
  return client;
}

async function call(client, name, args) {
  try {
    const result = await client.callTool({
      name,
      arguments: args
    });
    return {
      error: Boolean(result.isError),
      text: result.content.map(part => part.text).join('\n')
    };
  } catch (error) {
    return {
      error: true,
      text: error.message
    };
  }
}

const eventValues = {
  startDate: '2031-05-04',
  startTime: '18:00',
  endTime: '19:30',
  place: 'Fellowship hall',
  publicEvent: false
};

test.before(async () => {
  app.apos = await boot();
  const { apos } = app;
  app.system = apos.task.getReq({ mode: 'draft' });
  const home = await makeHousehold(apos, app.system, { title: 'Mcpcap household' });
  const person = (firstName, extra = {}) => makePerson(apos, app.system, home, {
    firstName,
    lastName: 'Mcpcap',
    email: `${firstName.toLowerCase()}@example.com`,
    ...extra
  });
  app.people = {
    office: await person('Officer', { officeAdmin: true }),
    editor: await person('Editor', { eventEditor: true }),
    member: await person('Plain')
  };
  await apos.doc.getManager('person-relationship').insert(app.system, {
    ...apos.doc.getManager('person-relationship').newInstance(),
    title: 'Mcpcap relationship',
    fromId: app.people.office._id,
    toId: app.people.member._id
  }).catch(() => null);
  await apos.doc.getManager('office-note').insert(app.system, {
    ...apos.doc.getManager('office-note').newInstance(),
    title: 'Mcpcap office note',
    personId: app.people.member._id
  }).catch(() => null);
  const user = (who, role) => ({
    _id: `user-${who._id}`,
    username: `person-${who._id}`,
    title: who.title,
    role,
    personId: who._id
  });
  app.users = {
    office: user(app.people.office, 'admin'),
    editor: user(app.people.editor, 'guest'),
    member: user(app.people.member, 'guest')
  };
});

test.after(async () => {
  await Promise.all(clients.map(client => client.close().catch(() => null)));
  await destroy(app.apos);
});

// ---------- how Claude finds the way in ----------

// Claude starts with a request with no token: the 401 names the resource's
// metadata, and that names the server that signs people in. Apostrophe 4.35 once
// answered 404 on one of these addresses and nothing noticed: the page checks
// passed while Claude could no longer be connected to the site.
test('Claude can find the sign-in addresses', async () => {
  const origin = `http://[::1]:${app.apos.modules['@apostrophecms/express'].server.address().port}`;
  const challenge = await fetch(`${origin}/api/v1/@apostrophecms/mcp`, { method: 'POST' });
  assert.equal(challenge.status, 401);
  const named = /resource_metadata="([^"]+)"/.exec(challenge.headers.get('www-authenticate'));
  assert.notEqual(named, null, 'the 401 names the resource metadata');
  const resource = await fetch(origin + new URL(named[1]).pathname);
  assert.equal(resource.status, 200);
  assert.equal((await resource.json()).authorization_servers.length, 1);
  const server = await fetch(`${origin}/.well-known/oauth-authorization-server`);
  assert.equal(server.status, 200);
  const found = await server.json();
  for (const key of [ 'issuer', 'authorization_endpoint', 'token_endpoint', 'registration_endpoint' ]) {
    assert.match(found[key], /^https?:\/\//, key);
  }
});

// ---------- what a connection can read ----------

const SECRETS = [
  [ 'person', 'Officer' ],
  [ 'household', 'Mcpcap household' ],
  [ 'person-relationship', 'Mcpcap relationship' ],
  [ 'office-note', 'Mcpcap office note' ]
];

async function seenBy(client, type, query) {
  const result = await call(client, 'search_content', {
    query,
    type
  });
  return result.text.includes(query);
}

test('capped: an office admin who signed in sees no people, households, relationships or notes', async () => {
  const client = await connect(app.apos, 'office');
  for (const [ type, query ] of SECRETS) {
    assert.equal(await seenBy(client, type, query), false, `${type} is visible`);
  }
});

test('capped: an admin API key sees none of it either', async () => {
  const client = await connect(app.apos, KEY);
  for (const [ type, query ] of SECRETS) {
    assert.equal(await seenBy(client, type, query), false, `${type} is visible`);
  }
});

test('the real person stays on the capped user, for the church\'s own tools', async () => {
  const mcp = app.apos.modules['@apostrophecms/mcp'];
  const identity = await mcp.verifyToken('office');
  assert.equal(identity.user.role, CAP_ON ? 'contributor' : 'admin');
  if (CAP_ON) {
    assert.equal(identity.user.realUser.role, 'admin');
    assert.equal(identity.user.realUser.personId, app.people.office._id);
  }
  const keyed = await mcp.verifyToken(KEY);
  assert.equal(keyed.user.role, CAP_ON ? 'contributor' : 'admin');
});

// ---------- what a connection can write ----------

test('an admin may draft an event, and it stays a draft', async () => {
  const client = await connect(app.apos, 'office');
  const created = await call(client, 'create_piece', {
    type: '@apostrophecms/event',
    title: 'Mcpcap draft supper',
    values: eventValues
  });
  assert.equal(created.error, false, created.text);
  const copies = await app.apos.doc.db.find({
    type: '@apostrophecms/event',
    title: 'Mcpcap draft supper'
  }).toArray();
  assert.deepEqual(copies.map(copy => copy.aposMode), [ 'draft' ]);
});

test('capped: an admin\'s image upload is refused', async () => {
  const client = await connect(app.apos, 'office');
  const result = await call(client, 'save_image_to_media', {
    data: PNG,
    fileName: 'mcpcap.png',
    title: 'Mcpcap image',
    alt: 'A single pixel'
  });
  assert.equal(result.error, true, result.text);
  assert.equal(await app.apos.doc.db.countDocuments({
    type: '@apostrophecms/image',
    title: 'Mcpcap image'
  }), 0);
});

test('publishing is not offered to a connection', async () => {
  const client = await connect(app.apos, 'office');
  const { tools } = await client.listTools();
  assert.equal(tools.some(tool => tool.name === 'publish_document'), false);
});

// ---------- who may connect ----------

// A write the server refuses comes back as a normal result: `written` empty and
// the reason under `refused`, with no error flag.
function writes(result) {
  return JSON.parse(result.text);
}

test('capped: a member-editor connects as a contributor and may draft an event, nothing else', async () => {
  const client = await connect(app.apos, 'editor');
  const created = writes(await call(client, 'create_piece', {
    type: '@apostrophecms/event',
    title: 'Mcpcap editor supper',
    values: eventValues
  }));
  assert.equal(created.written.length, 1, JSON.stringify(created));
  assert.equal(await app.apos.doc.db.countDocuments({
    type: '@apostrophecms/event',
    title: 'Mcpcap editor supper',
    aposMode: 'draft'
  }), 1);
  // Not the people, and not a write to anything but an event
  assert.equal(await seenBy(client, 'person', 'Officer'), false);
  for (const type of [ 'group', 'person', 'household', 'office-note' ]) {
    const refused = writes(await call(client, 'create_piece', {
      type,
      title: `Mcpcap sneaky ${type}`,
      values: {}
    }));
    assert.equal(refused.written.length, 0, `${type} was written`);
    assert.equal(refused.refused.length, 1, `${type} was not refused`);
    assert.equal(await app.apos.doc.db.countDocuments({
      type,
      title: `Mcpcap sneaky ${type}`
    }), 0);
  }
});

test('a member who may not edit events is refused', async () => {
  await assert.rejects(connect(app.apos, 'member'), /403|forbidden|may not work on content/i);
});

test('an unknown token is refused', async () => {
  await assert.rejects(connect(app.apos, 'nobody'), /401|invalid|unauthorized/i);
});

// ---------- the cap does the work, not the missing publish tool ----------

test('capped: with publishing switched on, an admin still cannot publish', async () => {
  const apos = await boot({ publishMcp: true });
  try {
    const system = apos.task.getReq({ mode: 'draft' });
    const draft = await apos.doc.getManager('@apostrophecms/event').insert(system, {
      ...apos.doc.getManager('@apostrophecms/event').newInstance(),
      title: 'Mcpcap unpublished supper',
      ...eventValues
    });
    const client = await connect(apos, KEY);
    const { tools } = await client.listTools();
    assert.equal(tools.some(tool => tool.name === 'publish_document'), true);
    const result = writes(await call(client, 'publish_document', { targets: [ { _id: draft._id } ] }));
    assert.equal(result.published.length, 0, JSON.stringify(result));
    assert.equal(await apos.doc.db.countDocuments({
      type: '@apostrophecms/event',
      title: 'Mcpcap unpublished supper',
      aposMode: 'published'
    }), 0);
  } finally {
    await destroy(apos);
  }
});

// ---------- the guard ----------

// Apostrophe exits the process when a module refuses to start, so the guard is
// run in a child process, beside one that starts normally.
function bootInChild(extraModules) {
  const script = `
    const h = require('./test-db/helpers.js');
    h.start(${JSON.stringify({
    'church-roles': {},
    '@apostrophecms/mcp': { enabled: true },
    ...extraModules
  })}).then(apos => { console.log('STARTED'); return h.destroy(apos); });
  `;
  const run = spawnSync(process.execPath, [ '--import', './test/clock.js', '-e', script ], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      APOS_BASE_URL: 'http://localhost:3000'
    },
    encoding: 'utf8',
    timeout: 120_000
  });
  return {
    started: run.status === 0 && run.stdout.includes('STARTED'),
    output: `${run.stdout}${run.stderr}`
  };
}

test('the server refuses to start when a type is missing viewRole: admin', () => {
  assert.equal(bootInChild({}).started, true, 'the church\'s own types should start');
  const leaky = bootInChild({ 'leaky-type': { extend: '@apostrophecms/piece-type' } });
  assert.equal(leaky.started, false);
  assert.match(leaky.output, /leaky-type/);
});
