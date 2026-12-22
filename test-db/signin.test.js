// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const { createFakeSender, createMailer } = require('../lib/mail.js');

let apos;
let req;
let sender;

test.before(async () => {
  sender = createFakeSender();
  apos = await start({
    'church-signin': {
      options: {
        mail: createMailer({
          sender,
          allowlist: [ '@example.com' ]
        })
      }
    }
  });
  req = apos.task.getReq();
});
test.after(async () => {
  await destroy(apos);
});

const verifyUrl = 'https://church.test/sign-in/verify';

async function signInEmail(email) {
  const before = sender.outbox().length;
  await apos.churchSignin.signin.requestLink({
    email,
    ip: `ip-${Math.random()}`,
    verifyUrl,
    locale: 'en'
  });
  const sent = sender.outbox().slice(before);
  if (!sent.length) {
    return null;
  }
  const { text } = sent[0];
  return {
    token: new URL(/https?:\/\/\S+/.exec(text)[0]).searchParams.get('token'),
    code: /\b\d{3} \d{3}\b/.exec(text)[0]
  };
}

async function link(email) {
  const sent = await signInEmail(email);
  return sent && sent.token;
}

// Wrong tries from different IPs, so only the per-code limit is in play.
async function guessWrong(email, code, times) {
  const wrong = code === '000 000' ? '111111' : '000000';
  for (let i = 0; i < times; i++) {
    const result = await apos.churchSignin.signin.redeemCode({
      email,
      code: wrong,
      ip: `guess-${Math.random()}`
    });
    assert.equal(result.ok, false);
  }
}

test('an adult member signs in once with an emailed link and gets a guest user', async () => {
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, { email: 'member@example.com' });
  const token = await link('member@example.com');
  assert.ok(token);
  const first = await apos.churchSignin.signin.redeem({
    token,
    ip: 'x'
  });
  assert.equal(first.ok, true);
  assert.equal(first.personId, person._id);
  assert.equal((await apos.churchSignin.signin.redeem({
    token,
    ip: 'x'
  })).ok, false);

  const user = await apos.churchSignin.userFor(person);
  assert.equal(user.role, 'guest');
  assert.equal(user.email, 'member@example.com');
  // The same person gets the same user next time.
  const again = await apos.churchSignin.userFor(person);
  assert.equal(again._id, user._id);
});

test('an office admin signs in as an admin, and the role follows the flag', async () => {
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, {
    email: 'office@example.com',
    officeAdmin: true
  });
  assert.equal((await apos.churchSignin.userFor(person)).role, 'admin');
  const demoted = await apos.person.update(req, {
    ...person,
    officeAdmin: false
  });
  assert.equal((await apos.churchSignin.userFor(demoted)).role, 'guest');
});

test('a minor gets no link', async () => {
  const household = await makeHousehold(apos, req);
  await makePerson(apos, req, household, {
    email: 'kid@example.com',
    dateOfBirth: '2016-01-01'
  });
  assert.equal(await link('kid@example.com'), null);
});

test('an address off the allowlist gets no link, even for a real member', async () => {
  const household = await makeHousehold(apos, req);
  await makePerson(apos, req, household, { email: 'stranger@gmail.com' });
  assert.equal(await link('stranger@gmail.com'), null);
});

test('an expired link fails', async () => {
  const household = await makeHousehold(apos, req);
  await makePerson(apos, req, household, { email: 'late@example.com' });
  const token = await link('late@example.com');
  await apos.churchSignin.tokens.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await apos.churchSignin.signin.redeem({
    token,
    ip: 'x'
  })).ok, false);
});

test('five wrong codes end the code, but the emailed link still signs in, once', async () => {
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, { email: 'guessed@example.com' });
  const { token, code } = await signInEmail('guessed@example.com');
  const { signin } = apos.churchSignin;
  await guessWrong('guessed@example.com', code, 5);
  assert.equal((await signin.redeemCode({
    email: 'guessed@example.com',
    code,
    ip: 'code-ip'
  })).ok, false, 'the right code is refused');
  assert.deepEqual(await signin.redeem({
    token,
    ip: 'link-ip'
  }), {
    ok: true,
    personId: person._id
  });
  assert.equal((await signin.redeem({
    token,
    ip: 'link-ip'
  })).ok, false, 'the link is single use');
});

test('four wrong codes leave the right one working, and using it spends the link', async () => {
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, { email: 'typo@example.com' });
  const { token, code } = await signInEmail('typo@example.com');
  const { signin } = apos.churchSignin;
  await guessWrong('typo@example.com', code, 4);
  assert.deepEqual(await signin.redeemCode({
    email: 'typo@example.com',
    code,
    ip: 'code-ip-2'
  }), {
    ok: true,
    personId: person._id
  });
  assert.equal((await signin.redeem({
    token,
    ip: 'link-ip-2'
  })).ok, false);
});

test('using the link spends the code', async () => {
  const household = await makeHousehold(apos, req);
  await makePerson(apos, req, household, { email: 'linkfirst@example.com' });
  const { token, code } = await signInEmail('linkfirst@example.com');
  const { signin } = apos.churchSignin;
  assert.equal((await signin.redeem({
    token,
    ip: 'link-ip-3'
  })).ok, true);
  assert.equal((await signin.redeemCode({
    email: 'linkfirst@example.com',
    code,
    ip: 'code-ip-3'
  })).ok, false);
});

test('another sign-in address signs the same person in, and no address can belong to two people', async () => {
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, {
    email: 'main.address@example.com',
    otherSigninEmails: 'Second.Address@example.com;  third.address@example.com, main.address@example.com'
  });
  const saved = await apos.doc.db.findOne({ _id: person._id });
  assert.deepEqual(saved.signinEmails, [ 'second.address@example.com', 'third.address@example.com' ], 'tidied, without the main one');

  const sentBefore = sender.outbox().length;
  const token = await link('second.address@example.com');
  assert.ok(token, 'the other address gets a link');
  assert.equal(sender.outbox()[sentBefore].to, 'second.address@example.com', 'sent to the address that asked');
  const result = await apos.churchSignin.signin.redeem({
    token,
    ip: 'y'
  });
  assert.equal(result.personId, person._id);

  await assert.rejects(() => makePerson(apos, req, household, { email: 'third.address@example.com' }), /already belongs/);
  await assert.rejects(() => makePerson(apos, req, household, {
    email: 'fresh.address@example.com',
    otherSigninEmails: 'main.address@example.com'
  }), /already belongs/);
});

// LGC-195: the old site's /directory is sent on with a 301, before any page
// runs; a signed-out visitor then gets the usual sign-in redirect and no
// member data.
test('the old /directory sends a signed-out visitor to sign in, showing no member data', async () => {
  const first = await apos.http.get('/directory/?from=old', {
    fullResponse: true,
    originalResponse: true,
    redirect: 'manual'
  });
  assert.equal(first.status, 301);
  assert.equal(first.headers.get('location'), '/members/directory?from=old');
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const second = await apos.http.get('/members/directory?from=old', {
    fullResponse: true,
    originalResponse: true,
    redirect: 'manual'
  });
  assert.equal(second.status, 302);
  assert.match(second.headers.get('location'), /\/sign-in/);
  const body = await second.text();
  const households = await apos.doc.db.find({ type: 'household' }).project({ title: 1 }).limit(20).toArray();
  for (const h of households) {
    assert.ok(!h.title || !body.includes(h.title), `no household name: ${h.title}`);
  }
});
