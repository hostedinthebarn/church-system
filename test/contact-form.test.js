// The public contact form's rules (LGC-190): what is sent, what is refused,
// what is quietly dropped, and what is never logged.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createContactForm, oneLine, cleanMessage } = require('../lib/contact-form.js');

function setup({ to = 'office-inbox@example.com', send, options } = {}) {
  let clock = new Date('2026-12-21T12:00:00Z');
  const attempts = [];
  const sent = [];
  const logs = [];
  const form = createContactForm({
    secret: 'test-secret',
    to: () => to,
    now: () => clock,
    options,
    log: (level, name, data) => logs.push({ level, name, data }),
    buildMessage: ({ name, email, message }) => ({
      subject: `Website message from ${name}`,
      text: `${name} <${email}> wrote:\n\n${message}`
    }),
    mailer: {
      send: send || (async message => {
        sent.push(message);
        return { sent: true };
      })
    },
    store: {
      addAttempt: async (kind, key, at) => attempts.push({ kind, key, at }),
      countAttempts: async (kind, key, since) => attempts.filter(a => a.kind === kind && a.key === key && a.at >= since).length
    }
  });
  return {
    form,
    sent,
    logs,
    attempts,
    wait: seconds => {
      clock = new Date(clock.getTime() + seconds * 1000);
    }
  };
}

const good = { name: 'Pat Visitor', email: 'Pat@Example.net', message: 'When is the gospel meeting?\r\nThanks.' };

test('a good message goes to the office address with the visitor as Reply-To', async () => {
  const { form, sent, wait } = setup();
  const token = form.issueToken();
  wait(10);
  const result = await form.submit({ ...good, token }, { ip: '1.2.3.4' });
  assert.deepEqual(result, { status: 'sent' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'office-inbox@example.com');
  assert.equal(sent[0].replyTo, 'pat@example.net');
  assert.equal(sent[0].subject, 'Website message from Pat Visitor');
  assert.match(sent[0].text, /gospel meeting\?\nThanks\./);
});

test('switched off when no office address is set: nothing is sent', async () => {
  const { form, sent, wait } = setup({ to: '' });
  const token = form.issueToken();
  wait(10);
  assert.deepEqual(await form.submit({ ...good, token }), { status: 'off' });
  assert.equal(sent.length, 0);
});

test('bots are told "sent" but nothing goes: honeypot, no token, forged, too fast, too old', async () => {
  const { form, sent, logs, wait } = setup();
  const fresh = form.issueToken();
  assert.deepEqual(await form.submit({ ...good, token: fresh }), { status: 'sent' }, 'too fast');
  wait(10);
  assert.deepEqual(await form.submit({ ...good, token: fresh, website: 'http://spam.test' }), { status: 'sent' }, 'honeypot');
  assert.deepEqual(await form.submit({ ...good }), { status: 'sent' }, 'no token');
  assert.deepEqual(await form.submit({ ...good, token: 'abc' }), { status: 'sent' }, 'junk token');
  const [ issued ] = fresh.split('.');
  assert.deepEqual(await form.submit({ ...good, token: `${issued}.forged` }), { status: 'sent' }, 'forged');
  assert.deepEqual(await form.submit({ ...good, token: `${Number(issued) - 1}.${fresh.split('.')[1]}` }), { status: 'sent' }, 'moved time');
  wait(25 * 3600);
  assert.deepEqual(await form.submit({ ...good, token: fresh }), { status: 'sent' }, 'expired');
  assert.equal(sent.length, 0);
  assert.deepEqual(logs.map(l => l.data.reason), [ 'too-fast', 'honeypot', 'no-token', 'no-token', 'bad-token', 'bad-token', 'expired' ]);
});

test('an empty form sent at once is refused as empty, not dropped as a bot', async () => {
  const { form, sent } = setup();
  const result = await form.submit({ token: form.issueToken() });
  assert.equal(result.status, 'invalid');
  assert.equal(sent.length, 0);
});

test('a person gets told what is wrong, field by field, and keeps what they typed', async () => {
  const { form, sent, wait } = setup({ options: { maxMessage: 20, maxName: 5 } });
  const token = form.issueToken();
  wait(10);
  const empty = await form.submit({ token });
  assert.equal(empty.status, 'invalid');
  assert.deepEqual(empty.errors, { name: 'required', email: 'required', message: 'required' });
  const bad = await form.submit({ token, name: 'Too long a name', email: 'not an email', message: 'x'.repeat(21) });
  assert.deepEqual(bad.errors, { name: 'tooLong', email: 'invalid', message: 'tooLong' });
  assert.equal(bad.values.email, 'not an email');
  assert.equal(sent.length, 0);
});

test('line breaks in the name or email never reach a header', async () => {
  const { form, sent, wait } = setup();
  const token = form.issueToken();
  wait(10);
  const result = await form.submit({ token, name: 'Pat\r\nBcc: x@evil.test', email: 'pat@example.net', message: 'Hi' });
  assert.equal(result.status, 'sent');
  assert.equal(sent[0].subject, 'Website message from Pat Bcc: x@evil.test');
  assert.doesNotMatch(sent[0].subject, /[\r\n]/);
  const injected = await form.submit({ token, name: 'Pat', email: 'pat@example.net\nBcc: x@evil.test', message: 'Hi' });
  assert.equal(injected.status, 'invalid');
  assert.equal(injected.errors.email, 'invalid');
});

test('rate limits: per IP and per address, an hour each; the address is kept only as a hash', async () => {
  const { form, sent, attempts, wait } = setup({ options: { perIpPerHour: 2, perEmailPerHour: 1 } });
  const token = form.issueToken();
  wait(10);
  assert.equal((await form.submit({ ...good, token }, { ip: 'a' })).status, 'sent');
  assert.equal((await form.submit({ ...good, token }, { ip: 'b' })).status, 'limited', 'same address, other IP');
  assert.equal((await form.submit({ ...good, email: 'two@example.net', token }, { ip: 'a' })).status, 'sent');
  assert.equal((await form.submit({ ...good, email: 'three@example.net', token }, { ip: 'a' })).status, 'limited', 'same IP');
  assert.equal(sent.length, 2);
  assert.doesNotMatch(JSON.stringify(attempts), /@example\.net/, 'no plain address stored');
  wait(3601);
  const later = form.issueToken();
  wait(10);
  assert.equal((await form.submit({ ...good, token: later }, { ip: 'a' })).status, 'sent', 'an hour later');
});

test('a send that fails or is refused shows the failure and never logs the visitor\'s words or address', async () => {
  for (const send of [
    async () => {
      throw new Error('network down');
    },
    async () => ({ sent: false, reason: 'not-allowlisted' }),
    async () => undefined
  ]) {
    const { form, logs, wait } = setup({ send });
    const token = form.issueToken();
    wait(10);
    const result = await form.submit({ ...good, token });
    assert.equal(result.status, 'failed');
    assert.equal(result.values.name, 'Pat Visitor');
    const logged = JSON.stringify(logs);
    assert.ok(!logged.includes('Pat') && !logged.includes('gospel'), logged);
  }
});

test('needs a secret; text helpers', () => {
  assert.throws(() => createContactForm({}), /secret/);
  assert.equal(oneLine(' a\r\nb\tc  '), 'a b c');
  assert.equal(oneLine(undefined), '');
  assert.equal(cleanMessage('a\r\nb\rc\u0007'), 'a\nb\nc');
  assert.equal(cleanMessage(null), '');
});
