// The public contact form (LGC-190), against a real database: /contact sends
// to the office address from the site config with the visitor as Reply-To,
// refuses bad input keeping what was typed, drops bots, and the block on a
// content page draws the same form, or nothing when the form is off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');
const { createFakeSender, createMailer, parseAllowlist } = require('../lib/mail.js');

let apos;
let req;
let site;

const outbox = () => apos.churchSignin.mailer.sender.outbox();
const tokenIn = html => (/name="token" value="([^"]+)"/.exec(html) || [])[1];
const post = body => apos.http.post('/contact', {
  send: 'form',
  body,
  fullResponse: true,
  originalResponse: true
});

test.before(async () => {
  apos = await start({
    'church-signin': {
      options: {
        mail: createMailer({
          sender: createFakeSender(),
          allowlist: parseAllowlist('@example.com')
        })
      }
    },
    '@apostrophecms/page': {
      options: {
        types: [ {
          name: '@apostrophecms/home-page',
          label: 'Home'
        }, {
          name: 'content-page',
          label: 'Content page'
        } ]
      }
    }
  });
  req = apos.task.getReq();
  site = apos.modules['church-site'].options.site;
  // A real person takes more than a few seconds; the test doesn't wait.
  apos.churchContact.form.config.minSeconds = 0;
});
test.after(async () => {
  await destroy(apos);
});

test('the contact page draws the form with a token and a hidden bot trap', async () => {
  const html = await apos.http.get('/contact', { parse: false });
  assert.match(html, /<h1>Contact us<\/h1>/);
  assert.ok(tokenIn(html), 'a token');
  assert.match(html, /<label for="contact-name">Your name<\/label>/);
  assert.match(html, /autocomplete="email"/);
  assert.match(html, /class="contact-trap" aria-hidden="true"/);
});

test('a message goes to the configured office address with the visitor as Reply-To', async () => {
  const token = tokenIn(await apos.http.get('/contact', { parse: false }));
  const before = outbox().length;
  const res = await post({
    name: 'Pat <Visitor>',
    email: 'pat.visitor@example.com',
    message: 'When is the gospel meeting?\nThanks & regards',
    website: '',
    token
  });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Thank you\. Your message has been sent to the church office\./);
  const sent = outbox().slice(before);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, site.contactForm.to);
  assert.equal(sent[0].replyTo, 'pat.visitor@example.com');
  assert.equal(sent[0].subject, 'Website message from Pat <Visitor>');
  assert.match(sent[0].text, /Pat <Visitor> <pat\.visitor@example\.com> sent this/);
  assert.match(sent[0].text, /gospel meeting\?\nThanks & regards/);
});

test('bad input is refused field by field, keeping what was typed (escaped); nothing is sent', async () => {
  const token = tokenIn(await apos.http.get('/contact', { parse: false }));
  const before = outbox().length;
  const res = await post({ name: '<b>Pat</b>', email: 'not-an-email', message: '', token });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /role="alert"/);
  assert.match(html, /<a href="#contact-email">Enter an email address like name@example\.com\.<\/a>/);
  assert.match(html, /<a href="#contact-message">Enter a message\.<\/a>/);
  assert.match(html, /id="contact-email"[^>]*value="not-an-email"[^>]*aria-invalid="true"/);
  assert.match(html, /value="&lt;b&gt;Pat&lt;\/b&gt;"/);
  assert.doesNotMatch(html, /<b>Pat<\/b>/);
  assert.equal(outbox().length, before);
});

test('a bot that fills the trap or skips the form is told "sent", and nothing goes', async () => {
  const token = tokenIn(await apos.http.get('/contact', { parse: false }));
  const before = outbox().length;
  const trapped = await post({ name: 'Bot', email: 'bot@example.com', message: 'Buy now', website: 'http://spam.test', token });
  assert.equal(trapped.status, 200);
  assert.match(await trapped.text(), /Thank you/);
  const tokenless = await post({ name: 'Bot', email: 'bot@example.com', message: 'Buy now' });
  assert.equal(tokenless.status, 200);
  assert.equal(outbox().length, before);
});

test('the block on a content page draws the form; with no office address the page and block go quiet', async () => {
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  const id = apos.util.generateId();
  await apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules['content-page'].newInstance(),
    title: 'Get in touch',
    slug: '/get-in-touch',
    visibility: 'public',
    main: {
      metaType: 'area',
      _id: apos.util.generateId(),
      items: [ { metaType: 'widget', type: 'church-contact-form', _id: id, heading: 'Write to us' } ]
    }
  });
  const html = await apos.http.get('/get-in-touch', { parse: false });
  assert.match(html, new RegExp(`<h2 id="contact-widget-${id}">Write to us</h2>`));
  assert.match(html, new RegExp(`<label for="contact-${id}-message">Message</label>`));
  assert.match(html, /action="\/contact"/);

  const was = site.contactForm.to;
  site.contactForm.to = '';
  try {
    const quiet = await apos.http.get('/get-in-touch', { parse: false });
    assert.doesNotMatch(quiet, /Write to us|contact-form|contact-off/);
    const page = await apos.http.get('/contact', { fullResponse: true }).catch(e => e);
    assert.equal(page.status, 404);
    const posted = await post({ name: 'Pat', email: 'pat@example.com', message: 'Hi' }).catch(e => e);
    assert.equal(posted.status, 404);
  } finally {
    site.contactForm.to = was;
  }
});

test('the rate-limit counts expire after a day and hold no plain address', async () => {
  const indexes = await apos.churchContact.attempts.indexes();
  assert.ok(indexes.some(i => i.expireAfterSeconds === 86400 && i.key.at === 1));
  const rows = await apos.churchContact.attempts.find({}).toArray();
  assert.ok(rows.length > 0);
  assert.doesNotMatch(JSON.stringify(rows), /pat\.visitor/);
});
