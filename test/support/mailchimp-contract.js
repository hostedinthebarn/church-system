// The contract: what our client expects of the Mailchimp API. It runs against
// the mock in `npm test`, and against a real free test account once (LGC-184)
// with CHURCH_MAILCHIMP=live plus the MAILCHIMP_* variables and
// MAILCHIMP_CONTRACT_LIVE=1. A difference between the two is a bug in the mock.
const test = require('node:test');
const assert = require('node:assert/strict');

function runContract(label, makeClient) {
  test(`${label}: ping and list`, async () => {
    const client = await makeClient();
    assert.ok((await client.ping()).health_status);
    assert.ok((await client.getList()).id);
  });

  test(`${label}: a draft is created, filled and checked, and not sent`, async () => {
    const client = await makeClient();
    const draft = await client.createDraft({
      subject: 'Sample weekly update',
      fromName: 'Sample Church Office',
      replyTo: 'office@example.com',
      html: '<p>Hello</p><p><a href="*|UNSUB|*">Unsubscribe</a></p>',
      text: 'Hello',
      testEmails: [ 'sam.sample@example.com' ]
    });
    assert.equal(draft.status, 'save');
    assert.equal(draft.ready, true);
  });
}

module.exports = { runContract };
