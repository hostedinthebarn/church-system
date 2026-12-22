const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createMailchimpMock, MOCK_CREDENTIAL, MOCK_LIST_ID
} = require('./support/mailchimp-mock');
const { runContract } = require('./support/mailchimp-contract');
const { mailchimpConfigFromEnv, mailchimpFromEnv } = require('../lib/mailchimp');

async function withMock(fn, env = {}) {
  const mock = createMailchimpMock();
  const base = await mock.listen();
  try {
    const client = mailchimpFromEnv({
      CHURCH_MAILCHIMP: 'mock',
      MAILCHIMP_API_BASE: base,
      MAILCHIMP_CREDENTIAL: MOCK_CREDENTIAL,
      MAILCHIMP_LIST_ID: MOCK_LIST_ID,
      ...env
    });
    return await fn(client, mock, base);
  } finally {
    await mock.close();
  }
}

// The same contract the real test account will run (LGC-184).
if (process.env.MAILCHIMP_CONTRACT_LIVE === '1') {
  runContract('real account', async () => mailchimpFromEnv(process.env));
} else {
  runContract('mock', async () => {
    const mock = createMailchimpMock();
    const base = await mock.listen();
    test.after(() => mock.close());
    return mailchimpFromEnv({
      CHURCH_MAILCHIMP: 'mock',
      MAILCHIMP_API_BASE: base,
      MAILCHIMP_CREDENTIAL: MOCK_CREDENTIAL,
      MAILCHIMP_LIST_ID: MOCK_LIST_ID
    });
  });
}

test('config: off by default, bad mode refused', () => {
  assert.equal(mailchimpConfigFromEnv({}).mode, 'off');
  assert.throws(() => mailchimpConfigFromEnv({ CHURCH_MAILCHIMP: 'yes' }), /must be/);
});

test('off: every call throws and nothing is fetched', async () => {
  let called = false;
  const client = mailchimpFromEnv({}, {
    fetchImpl: () => {
      called = true;
    }
  });
  await assert.rejects(client.ping(), /off/);
  assert.equal(called, false);
});

test('a wrong key is refused with the status', async () => {
  await withMock(async (client, mock, base) => {
    const bad = mailchimpFromEnv({
      CHURCH_MAILCHIMP: 'mock',
      MAILCHIMP_API_BASE: base,
      MAILCHIMP_CREDENTIAL: 'wrong',
      MAILCHIMP_LIST_ID: MOCK_LIST_ID
    });
    await assert.rejects(bad.ping(), err => err.status === 401);
  });
});

test('members: list, filter, add, duplicate refused', async () => {
  await withMock(async client => {
    assert.equal((await client.listMembers()).total_items, 3);
    assert.equal((await client.listMembers({ status: 'subscribed' })).total_items, 2);
    await client.addMember({
      email_address: 'new.person@example.com',
      status: 'subscribed'
    });
    await assert.rejects(client.addMember({ email_address: 'new.person@example.com' }), err => err.status === 400);
  });
});

test('a draft with no unsubscribe link is not ready and gets no test send', async () => {
  await withMock(async (client, mock) => {
    const draft = await client.createDraft({
      subject: 'x',
      fromName: 'y',
      replyTo: 'a@example.com',
      html: '<p>Hi</p>',
      text: 'Hi',
      testEmails: [ 'sam.sample@example.com' ]
    });
    assert.equal(draft.ready, false);
    assert.deepEqual(draft.problems, [ 'Unsubscribe link' ]);
    assert.equal(mock.log.tests.length, 0);
  });
});

test('creating a draft never sends', async () => {
  await withMock(async (client, mock) => {
    await client.createDraft({
      subject: 's',
      fromName: 'n',
      replyTo: 'a@example.com',
      html: '<p>Hi *|UNSUB|*</p>',
      text: 'Hi',
      testEmails: [ 'sam.sample@example.com' ]
    });
    assert.equal(mock.log.sends.length, 0);
    assert.equal(mock.log.tests.length, 1);
  });
});

test('emergency send: needs confirm, reaches only subscribed members, once', async () => {
  await withMock(async (client, mock) => {
    const draft = await client.createDraft({
      subject: 'Building closed',
      fromName: 'n',
      replyTo: 'a@example.com',
      html: '<p>Closed. *|UNSUB|*</p>',
      text: 'Closed'
    });
    await assert.rejects(client.sendNow(draft.id), /confirm/);
    assert.equal(mock.log.sends.length, 0);
    await client.sendNow(draft.id, { confirm: true });
    assert.deepEqual(mock.log.sends[0].recipients, [ 'sam.sample@example.com', 'casey.office@example.com' ]);
    await assert.rejects(
      client.sendNow(draft.id, { confirm: true }),
      err => err.status === 400
    );
  });
});

test('live sends are refused unless the list is on the allowlist (Gary, 2026-12-16)', async () => {
  const live = {
    CHURCH_MAILCHIMP: 'live',
    MAILCHIMP_LIST_ID: MOCK_LIST_ID
  };
  // Pointed at the mock so no real API is ever near this test.
  await withMock(async (client, mock) => {
    const draft = await client.createDraft({
      subject: 's',
      fromName: 'n',
      replyTo: 'a@example.com',
      html: '<p>*|UNSUB|*</p>',
      text: 't'
    });
    await assert.rejects(client.sendNow(draft.id, { confirm: true }), /ALLOWLIST/);
    assert.equal(mock.log.sends.length, 0);
  }, live);
  await withMock(async (client, mock) => {
    await assert.rejects(client.sendNow('abc', { confirm: true }), /ALLOWLIST/);
    assert.equal(mock.log.sends.length, 0);
  }, {
    ...live,
    MAILCHIMP_LIVE_LIST_ALLOWLIST: 'someotherlist'
  });
  await withMock(async (client, mock) => {
    const draft = await client.createDraft({
      subject: 's',
      fromName: 'n',
      replyTo: 'a@example.com',
      html: '<p>*|UNSUB|*</p>',
      text: 't'
    });
    await client.sendNow(draft.id, { confirm: true });
    assert.equal(mock.log.sends.length, 1);
  }, {
    ...live,
    MAILCHIMP_LIVE_LIST_ALLOWLIST: `other, ${MOCK_LIST_ID}`
  });
});
