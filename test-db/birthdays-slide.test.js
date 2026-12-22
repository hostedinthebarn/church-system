// The birthdays slide for the announcement loop (LGC-136): office only, the
// Monday to Saturday after the chosen Sunday, minors only when the church
// switches them on, and a real 1920 x 1080 PNG.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy, makeHousehold, makePerson } = require('./helpers.js');

let apos;
let req;
let office;
const SUNDAY = '2027-03-07';
const url = `/bulletin/${SUNDAY}/birthdays.png`;

async function signedIn(username, role) {
  const which = role === 'admin' ? 'office' : 'member';
  await apos.user.insert(req, {
    ...apos.user.newInstance(),
    title: username,
    username,
    email: `${username}@example.com`,
    role,
    password: 'a-long-test-password-' + which
  });
  const jar = apos.http.jar();
  await apos.http.post('/api/v1/@apostrophecms/login/login', {
    jar,
    body: {
      username,
      password: 'a-long-test-password-' + which,
      session: true
    }
  });
  await apos.http.get('/', { jar });
  return jar;
}
const get = (path, options) => apos.http.get(path, {
  fullResponse: true,
  originalResponse: true,
  redirect: 'manual',
  ...options
});

test.before(async () => {
  apos = await start();
  req = apos.task.getReq();
  const household = await makeHousehold(apos, req);
  const tom = await makePerson(apos, req, household, { firstName: 'Tom', lastName: 'Long', dateOfBirth: '1960-01-01' });
  const ann = await makePerson(apos, req, household, { firstName: 'Ann', lastName: 'Long', dateOfBirth: '1962-03-08' });
  await makePerson(apos, req, household, { firstName: 'Kit', lastName: 'Long', dateOfBirth: '2016-03-09' });
  await makePerson(apos, req, household, { firstName: 'Sunny', lastName: 'Before', dateOfBirth: '1970-03-07' });
  await makePerson(apos, req, household, { firstName: 'Hal', lastName: 'Hidden', dateOfBirth: '1970-03-10', hiddenFields: [ 'birthday' ] });
  await apos.personRelationship.insert(req, {
    ...apos.personRelationship.newInstance(),
    kind: 'spouse',
    personAIds: [ tom._id ],
    personBIds: [ ann._id ],
    anniversary: '1990-03-08'
  });
  office = await signedIn('slide-office', 'admin');
});
test.after(async () => {
  await destroy(apos);
});

test('signed out gets nothing; a member who is not office staff is refused', async () => {
  assert.equal((await get(url, { jar: apos.http.jar() })).status, 404);
  const member = await signedIn('slide-member', 'guest');
  assert.equal((await get(url, { jar: member })).status, 403);
});

test('the slide lists the Monday to Saturday after the Sunday, a couple as M/M, no minors, nothing hidden', async () => {
  const res = await get(`${url}?view=html`, { jar: office });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const html = await res.text();
  // The names and dates only: the embedded fonts are long base64 text.
  const text = html.replace(/<style>[\s\S]*?<\/style>/, '');
  assert.match(text, /<span class="date">Mar\. 8th<\/span><span class="names"><span>Ann Long<\/span><span>M\/M T\. Long<\/span><\/span>/);
  for (const leak of [ 'Kit', 'Sunny', 'Hal', '1962', '1990' ]) {
    assert.ok(!text.includes(leak), `${leak} leaked`);
  }
});

test('minors appear only when the church switches includeMinors on, read from the site config', async () => {
  const announcements = apos.modules['church-site'].options.site.announcements;
  assert.equal(announcements.includeMinors, false, 'off by default in the site config');
  announcements.includeMinors = true;
  try {
    const html = await (await get(`${url}?view=html`, { jar: office })).text();
    assert.match(html, /<span class="date">Mar\. 9th<\/span><span class="names"><span>Kit Long<\/span>/);
  } finally {
    announcements.includeMinors = false;
  }
});

test('the download is a 1920 x 1080 PNG named for the Sunday', async () => {
  const res = await get(url, { jar: office });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.match(res.headers.get('content-disposition'), /birthdays-2027-03-07\.png/);
  const png = Buffer.from(await res.arrayBuffer());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1920);
  assert.equal(png.readUInt32BE(20), 1080);
});
