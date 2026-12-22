// The public contact form (LGC-190): a visitor's name, email and message,
// emailed to the church office with the visitor as Reply-To. Nothing is
// stored but the rate-limit counts (an IP or a hashed address and a time).
//
// Spam: a hidden field people never fill (honeypot), and a signed token from
// when the form was drawn, so a post that comes too fast, too late or with no
// form at all is quietly dropped. A bot is told "sent" either way; a person
// who hits the rate limit is told to try later.
//
// Plain functions, no Apostrophe.
const crypto = require('node:crypto');

const DEFAULTS = {
  maxName: 100,
  maxMessage: 2000,
  minSeconds: 3,
  maxHours: 24,
  perIpPerHour: 3,
  perEmailPerHour: 2
};

// Letters, then a single @, then a dotted domain; no spaces or line breaks.
function looksLikeEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// One line of text: control characters (line breaks included) become spaces.
function oneLine(value) {
  // eslint-disable-next-line no-control-regex
  return String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// The message keeps its line breaks; other control characters go.
function cleanMessage(value) {
  // eslint-disable-next-line no-control-regex
  return String(value || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
}

function sign(secret, text) {
  return crypto.createHmac('sha256', secret).update(text).digest('base64url');
}

function hashAddress(secret, email) {
  return sign(secret, `contact-email:${email.toLowerCase()}`);
}

// store: addAttempt(kind, key, at), countAttempts(kind, key, since)
// mailer: { send({ to, subject, text, replyTo }) } -> { sent, reason? }
// to(): the office address, '' when the form is switched off
// buildMessage({ name, email, message }): { subject, text }
function createContactForm({
  store,
  mailer,
  secret,
  to,
  buildMessage,
  log = () => {},
  now = () => new Date(),
  options = {}
}) {
  if (!secret) {
    throw new Error('The contact form needs a secret to sign its tokens');
  }
  const config = {
    ...DEFAULTS,
    ...options
  };

  // The token drawn into the form: when it was drawn, signed.
  function issueToken() {
    const issued = String(now().getTime());
    return `${issued}.${sign(secret, `contact:${issued}`)}`;
  }

  function tokenProblem(token) {
    const [ issued, mac ] = String(token || '').split('.');
    if (!/^\d+$/.test(issued || '') || !mac) {
      return 'no-token';
    }
    const expected = Buffer.from(sign(secret, `contact:${issued}`));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
      return 'bad-token';
    }
    const age = now().getTime() - Number(issued);
    if (age < config.minSeconds * 1000) {
      return 'too-fast';
    }
    if (age > config.maxHours * 3600 * 1000) {
      return 'expired';
    }
    return null;
  }

  // -> { name, email, message, errors: { field: problem } }
  function check(form) {
    const name = oneLine(form.name);
    const email = oneLine(form.email).toLowerCase();
    const message = cleanMessage(form.message);
    const errors = {};
    if (!name) {
      errors.name = 'required';
    } else if (name.length > config.maxName) {
      errors.name = 'tooLong';
    }
    if (!email) {
      errors.email = 'required';
    } else if (!looksLikeEmail(email)) {
      errors.email = 'invalid';
    }
    if (!message) {
      errors.message = 'required';
    } else if (message.length > config.maxMessage) {
      errors.message = 'tooLong';
    }
    return {
      name,
      email,
      message,
      errors
    };
  }

  async function limited(kind, key, max, at) {
    const since = new Date(at.getTime() - 3600 * 1000);
    return (await store.countAttempts(kind, key, since)) >= max;
  }

  // form: { name, email, message, website (the honeypot), token }
  // -> { status: 'sent' | 'invalid' | 'limited' | 'failed' | 'off', errors?, values? }
  // A dropped bot post answers 'sent'; the log says why.
  async function submit(form = {}, { ip = '' } = {}) {
    const office = to();
    if (!office) {
      return { status: 'off' };
    }
    const at = now();
    if (oneLine(form.website)) {
      log('info', 'contact-dropped', { reason: 'honeypot' });
      return { status: 'sent' };
    }
    // The fields first: refusing them sends nothing, so a person who presses
    // Send on an empty form at once is told what's missing, not "sent".
    const values = check(form);
    if (Object.keys(values.errors).length) {
      return {
        status: 'invalid',
        errors: values.errors,
        values
      };
    }
    const problem = tokenProblem(form.token);
    if (problem) {
      log('info', 'contact-dropped', { reason: problem });
      return { status: 'sent' };
    }
    const emailKey = hashAddress(secret, values.email);
    if (await limited('contact-ip', ip, config.perIpPerHour, at) ||
      await limited('contact-email', emailKey, config.perEmailPerHour, at)) {
      log('info', 'contact-limited', {});
      return {
        status: 'limited',
        values
      };
    }
    await store.addAttempt('contact-ip', ip, at);
    await store.addAttempt('contact-email', emailKey, at);
    const { subject, text } = buildMessage(values);
    let result;
    try {
      result = await mailer.send({
        to: office,
        subject,
        text,
        replyTo: values.email
      });
    } catch (error) {
      // Never the visitor's words or address in the log.
      log('error', 'contact-send-failed', { error: error.message });
      return {
        status: 'failed',
        values
      };
    }
    if (!result || !result.sent) {
      log('error', 'contact-send-failed', { reason: (result && result.reason) || 'unknown' });
      return {
        status: 'failed',
        values
      };
    }
    return { status: 'sent' };
  }

  return {
    config,
    issueToken,
    submit
  };
}

module.exports = {
  DEFAULTS,
  createContactForm,
  oneLine,
  cleanMessage
};
