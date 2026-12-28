// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-207: someone who isn't signed in when they connect Claude is sent to the
// church's sign-in page, and after signing in, by the emailed link or the typed
// code, lands on Claude's approval page and not the home page. Everything
// here is real HTTP against the running app: Apostrophe's OAuth server, the
// church's sign-in page, and a cookie jar.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const { createFakeSender, createMailer } = require('../lib/mail.js');

const BASE = 'http://localhost:3000';
const REDIRECT = 'http://localhost:33418/callback';
const APPROVAL = '/api/v1/@apostrophecms/oauth/authorize';

let apos;
let origin;
let sender;
let system;
let household;
let clientId;
let authorizeUrl;
let counter = 0;

test.before(async () => {
  sender = createFakeSender();
  apos = await start({
    'church-roles': {},
    'event-office': {},
    'church-signin': {
      options: {
        mail: createMailer({
          sender,
          allowlist: [ '@example.com' ]
        }),
        // Many sign-ins from one address; the limits have their own tests
        limits: {
          perIp: 1000,
          perEmail: 1000,
          failedRedeemsPerIp: 1000
        }
      }
    },
    '@apostrophecms/mcp': { enabled: true },
    '@apostrophecms/harness': { options: { publishMcp: false } }
  }, { baseUrl: BASE });
  origin = `http://[::1]:${apos.modules['@apostrophecms/express'].server.address().port}`;
  system = apos.task.getReq({ mode: 'draft' });
  household = await makeHousehold(apos, system, { title: 'Return household' });

  // Claude registers itself, then sends the person to approve it
  const registered = await fetch(`${origin}/api/v1/@apostrophecms/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test Claude',
      redirect_uris: [ REDIRECT ],
      token_endpoint_auth_method: 'none',
      grant_types: [ 'authorization_code' ],
      response_types: [ 'code' ]
    })
  });
  assert.equal(registered.status, 201, await registered.clone().text());
  clientId = (await registered.json()).client_id;
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: crypto.createHash('sha256').update('a-verifier-of-sufficient-length-0123456789').digest('base64url'),
    code_challenge_method: 'S256',
    state: 'state-1',
    scope: 'content',
    resource: `${BASE}/api/v1/@apostrophecms/mcp`
  });
  authorizeUrl = `${APPROVAL}?${query}`;
});

test.after(async () => {
  await destroy(apos);
});

// ---------- a browser, by hand ----------

function browser() {
  const jar = new Map();
  return {
    async go(path, { method = 'GET', form = null } = {}) {
      const response = await fetch(origin + path, {
        method,
        redirect: 'manual',
        headers: {
          ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...(jar.size ? { Cookie: [ ...jar ].map(([ name, value ]) => `${name}=${value}`).join('; ') } : {})
        },
        body: form ? new URLSearchParams(form) : undefined
      });
      for (const line of response.headers.getSetCookie()) {
        const [ pair ] = line.split(';');
        const at = pair.indexOf('=');
        jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return {
        status: response.status,
        location: response.headers.get('location'),
        text: await response.text()
      };
    }
  };
}

// One pass, so an entity that decodes to another entity's text is left alone
const ENTITIES = {
  amp: '&',
  quot: '"',
  '#39': '\'',
  '#x2F': '/'
};
const unescapeHtml = text => text.replace(/&(amp|quot|#39|#x2F);/g, (whole, name) => ENTITIES[name]);
const hiddenReturnTo = page => {
  const found = /<input type="hidden" name="returnTo" value="([^"]*)"/.exec(page.text);
  return found && unescapeHtml(found[1]);
};

async function member(extra = {}) {
  counter += 1;
  const person = await makePerson(apos, system, household, {
    firstName: `Return${counter}`,
    lastName: 'Walker',
    email: `return${counter}@example.com`,
    ...extra
  });
  return person;
}

// The email's link token and typed code, for the latest message to this person
function mailFor(person) {
  const message = sender.outbox().filter(sent => sent.to === person.email).at(-1);
  return {
    token: new URL(/https?:\/\/\S+/.exec(message.text)[0]).searchParams.get('token'),
    code: /\b\d{3} \d{3}\b/.exec(message.text)[0],
    text: message.text
  };
}

// Asks for a link at the page, as `returnTo` says, and signs in the way given.
async function signInFor(person, { returnTo, how }) {
  const page = browser();
  const form = await page.go(`/sign-in${returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`}`);
  assert.equal(form.status, 200);
  const sent = await page.go('/sign-in', {
    method: 'POST',
    form: {
      email: person.email,
      // What the form carries; a person can send anything
      ...(returnTo === undefined ? {} : { returnTo })
    }
  });
  assert.equal(sent.status, 200);
  const mail = mailFor(person);
  const done = how === 'link'
    ? await page.go('/sign-in/verify', {
      method: 'POST',
      form: { token: mail.token }
    })
    : await page.go('/sign-in/code', {
      method: 'POST',
      form: {
        email: person.email,
        code: mail.code
      }
    });
  return {
    page,
    form,
    mail,
    done
  };
}

// ---------- the way in ----------

test('Apostrophe sends someone who is not signed in to the church\'s sign-in page', async () => {
  assert.equal(apos.login.getLoginUrl(), '/sign-in');
  const page = browser();
  const response = await page.go(authorizeUrl);
  assert.equal(response.status, 302);
  assert.equal(response.location, `/sign-in?returnTo=${encodeURIComponent(authorizeUrl)}`);
});

test('the sign-in page carries it, and the emailed message does not', async () => {
  const person = await member();
  const page = browser();
  const form = await page.go(`/sign-in?returnTo=${encodeURIComponent(authorizeUrl)}`);
  assert.equal(hiddenReturnTo(form), authorizeUrl);
  await page.go('/sign-in', {
    method: 'POST',
    form: {
      email: person.email,
      returnTo: authorizeUrl
    }
  });
  const mail = mailFor(person);
  assert.equal(mail.text.includes(clientId), false);
  assert.equal(mail.text.includes('returnTo'), false);
});

// ---------- and back ----------

for (const how of [ 'link', 'code' ]) {
  test(`signing in by ${how} ends on Claude's approval page, which names the person`, async () => {
    // Only the office and member-editors may connect Claude
    const person = await member({ officeAdmin: true });
    const {
      page, done
    } = await signInFor(person, {
      returnTo: authorizeUrl,
      how
    });
    assert.equal(done.status, 302);
    assert.equal(done.location, authorizeUrl);
    const approval = await page.go(done.location);
    assert.equal(approval.status, 200, approval.text.slice(0, 300));
    assert.match(approval.text, /Test Claude/);
    assert.match(approval.text, new RegExp(person.title));
    assert.match(approval.text, /Allow/i);
  });
}

test('the link can be opened on another device: the code form still returns to Claude', async () => {
  const person = await member();
  const asking = browser();
  await asking.go('/sign-in', {
    method: 'POST',
    form: {
      email: person.email,
      returnTo: authorizeUrl
    }
  });
  const mail = mailFor(person);
  // A different browser spends the link; it knows nothing of the first
  const elsewhere = browser();
  const done = await elsewhere.go('/sign-in/verify', {
    method: 'POST',
    form: { token: mail.token }
  });
  assert.equal(done.location, authorizeUrl);
});

test('someone already signed in who opens the sign-in page goes on to the approval page', async () => {
  const person = await member();
  const {
    page, done
  } = await signInFor(person, {
    returnTo: undefined,
    how: 'code'
  });
  assert.equal(done.location, '/');
  const again = await page.go(`/sign-in?returnTo=${encodeURIComponent(authorizeUrl)}`);
  assert.equal(again.status, 302);
  assert.equal(again.location, authorizeUrl);
});

// ---------- only our own approval page ----------

const BAD = [
  'https://evil.example/',
  `https://evil.example${authorizeUrl}`,
  '//evil.example/',
  `//evil.example${APPROVAL}`,
  '/\\evil.example',
  '/%2F%2Fevil.example',
  '/members',
  `${APPROVAL}/../../x`,
  `${APPROVAL}\t`
];

test('a returnTo that is not the approval page is dropped: the form never carries it', async () => {
  for (const returnTo of BAD) {
    const page = browser();
    const form = await page.go(`/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
    assert.equal(form.status, 200);
    assert.equal(hiddenReturnTo(form), null, returnTo);
  }
});

test('a returnTo that is not the approval page is dropped: a posted one goes home, link or code', async () => {
  let how = 'link';
  for (const returnTo of BAD) {
    const person = await member();
    const { done } = await signInFor(person, {
      returnTo,
      how
    });
    assert.equal(done.status, 302, returnTo);
    assert.equal(done.location, '/', returnTo);
    how = how === 'link' ? 'code' : 'link';
  }
});

// ---------- who may reach the approval page ----------

test('a member-editor may approve Claude; a plain member is refused', async () => {
  const editor = await member({ eventEditor: true });
  const plain = await member();
  const asEditor = await signInFor(editor, {
    returnTo: authorizeUrl,
    how: 'code'
  });
  const editorPage = await asEditor.page.go(asEditor.done.location);
  assert.equal(editorPage.status, 200, editorPage.text.slice(0, 300));
  const asPlain = await signInFor(plain, {
    returnTo: authorizeUrl,
    how: 'code'
  });
  const plainPage = await asPlain.page.go(asPlain.done.location);
  assert.equal(plainPage.status, 403);
});

test('a guest whose permission was taken away after sign-in cannot connect with a stale note', async () => {
  const mcp = apos.modules['@apostrophecms/mcp'];
  const person = await member();
  const stale = {
    _id: `user-${person._id}`,
    username: `person-${person._id}`,
    title: person.title,
    role: 'guest',
    personId: person._id,
    // signed in once when they could, since lost
    eventAccess: true
  };
  const capped = await mcp.capUser(stale);
  assert.equal(capped.role, 'guest');
  assert.equal(capped.eventAccess, false);
  assert.equal(mcp.canConnect({ user: capped }), false);
});
