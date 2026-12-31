// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-231: Claude may draft the weekly update as a blog post from the author's rough
// notes (LGC-131), and may not publish it. Real MCP client, real route, real cap,
// connected as the office administrator.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const {
  stubOauth, connect, call, closeAll
} = require('./mcp-client.js');
const { todayIn } = require('../lib/events-block.js');
const { timeZone } = require('../lib/time-zone.js');

const POST = 'blog-post';

let apos;
const users = {};
const clients = [];

test.before(async () => {
  apos = await start({
    'church-roles': {},
    'church-mcp': {},
    '@apostrophecms/mcp': { enabled: true },
    // Publishing switched on, so a refusal is the cap's doing and not a missing tool
    '@apostrophecms/harness': { options: { publishMcp: true } }
  }, { baseUrl: 'http://localhost:3000' });
  const system = apos.task.getReq({ mode: 'draft' });
  const household = await makeHousehold(apos, system, { title: 'Blog draft household' });
  const office = await makePerson(apos, system, household, {
    firstName: 'Officer',
    lastName: 'Blogdraft',
    email: 'officer-blogdraft@example.com',
    officeAdmin: true
  });
  users.office = {
    _id: `user-${office._id}`,
    username: `person-${office._id}`,
    title: office.title,
    role: 'admin',
    personId: office._id
  };
  stubOauth(apos, users);
});

test.after(async () => {
  await closeAll(clients);
  await destroy(apos);
});

const copies = (title, aposMode) => apos.doc.db.find({
  type: POST,
  title,
  ...(aposMode && { aposMode })
}).toArray();

test('Claude drafts a post: title, summary and body, saved as a draft and nothing else', async () => {
  const client = await connect(apos, 'office', clients);
  const created = await call(client, 'create_piece', {
    type: POST,
    title: 'Blogdraft weekly update',
    values: {
      publishedOn: '2031-05-04',
      summary: 'The update for the week.'
    }
  });
  assert.equal(created.error, false, created.text);
  const id = created.json.written[0]._id;
  const added = await call(client, 'add_widgets', {
    _id: id,
    area: 'body',
    widgets: [ {
      type: '@apostrophecms/rich-text',
      content: '<p>Rough notes from the author.</p>'
    } ]
  });
  assert.equal(added.error, false, added.text);
  const all = await copies('Blogdraft weekly update');
  assert.deepEqual(all.map(copy => copy.aposMode), [ 'draft' ]);
  assert.equal(all[0].publishedOn, '2031-05-04');
  assert.equal(all[0].summary, 'The update for the week.');
  assert.equal(all[0].body.items.length, 1);
  assert.match(all[0].body.items[0].content, /Rough notes from the author/);
});

test('with no date given, the draft is dated today in the church\'s time zone', async () => {
  const client = await connect(apos, 'office', clients);
  // Church-local midnight may pass during the call, so either side's date will do
  const before = todayIn(timeZone(), new Date());
  const created = await call(client, 'create_piece', {
    type: POST,
    title: 'Blogdraft undated',
    values: { summary: 'No date given.' }
  });
  const after = todayIn(timeZone(), new Date());
  assert.equal(created.error, false, created.text);
  const [ draft ] = await copies('Blogdraft undated', 'draft');
  assert.ok([ before, after ].includes(draft.publishedOn), `${draft.publishedOn} is not ${before} or ${after}`);
});

test('a summary over 300 characters is cut to 300, never stored longer', async () => {
  const client = await connect(apos, 'office', clients);
  const created = await call(client, 'create_piece', {
    type: POST,
    title: 'Blogdraft long summary',
    values: { summary: 'x'.repeat(450) }
  });
  assert.equal(created.error, false, created.text);
  const [ draft ] = await copies('Blogdraft long summary', 'draft');
  assert.equal(draft.summary.length, 300);
  const updated = await call(client, 'update_document', {
    targets: [ {
      _id: draft._id,
      values: { summary: 'y'.repeat(450) }
    } ]
  });
  assert.equal(updated.error, false, updated.text);
  assert.equal(updated.json.written.length, 1, updated.text);
  assert.equal(updated.json.refused?.length ?? 0, 0, updated.text);
  const [ after ] = await copies('Blogdraft long summary', 'draft');
  assert.equal(after.summary, 'y'.repeat(300));
});

test('Claude cannot publish a post, even with the publish tool switched on', async () => {
  const client = await connect(apos, 'office', clients);
  const { tools } = await client.listTools();
  assert.equal(tools.some(tool => tool.name === 'publish_document'), true);
  const [ draft ] = await copies('Blogdraft weekly update', 'draft');
  const result = await call(client, 'publish_document', { targets: [ { _id: draft._id } ] });
  assert.equal(result.json.published.length, 0, result.text);
  assert.equal(result.json.refused.length, 1, result.text);
  assert.deepEqual(await copies('Blogdraft weekly update', 'published'), []);
});

test('the draft shows in the editor\'s list, unpublished', async () => {
  const req = apos.task.getReq({
    mode: 'draft',
    role: 'admin'
  });
  const listed = await apos.modules[POST].find(req, { title: 'Blogdraft weekly update' }).toArray();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].lastPublishedAt, undefined);
  assert.equal(listed[0].aposMode, 'draft');
});
