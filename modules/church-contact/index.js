// The public contact form (LGC-190), the Apostrophe side. The rules are in
// lib/contact-form.js. GET /contact is a page with the form; the
// church-contact-form block draws the same form on a content page. Both post
// to /contact, which sends through the shared mailer (lib/mail.js) to the
// office address from the site config, and answers on the same page: a
// thank-you, or the form again with what was wrong and what was typed.
const { createContactForm } = require('../../lib/contact-form.js');

const PATH = '/contact';

module.exports = {
  options: {
    alias: 'churchContact',
    // A plain HTML form can't send Apostrophe's CSRF header. It sends nothing
    // secret, and the signed token in the form stands in against forgery.
    csrfExceptions: [ PATH ]
  },
  init(self) {
    self.attempts = self.apos.db.collection('churchContactAttempts');
    const site = () => self.apos.modules['church-site'].options.site;
    const settings = () => site().contactForm || {};
    const express = self.apos.modules['@apostrophecms/express'].options;
    self.form = createContactForm({
      secret: express.session && express.session.secret,
      // The one shared mailer (and its allowlist), looked up when sending so
      // module order doesn't matter.
      mailer: { send: message => self.apos.churchSignin.mailer.send(message) },
      to: () => settings().to || '',
      options: settings().limits || {},
      store: {
        addAttempt: (kind, key, at) => self.attempts.insertOne({ kind, key, at }),
        countAttempts: (kind, key, since) => self.attempts.countDocuments({
          kind,
          key,
          at: { $gte: since }
        })
      },
      // Plain text for the office (in English, the office's language), so
      // nothing is HTML-escaped.
      buildMessage: ({ name, email, message }) => {
        const t = key => self.apos.i18n.i18next.t(key, {
          lng: 'en',
          name,
          email,
          interpolation: { escapeValue: false }
        });
        return {
          subject: t('church:contactMailSubject'),
          text: `${t('church:contactMailIntro')}\n\n${message}\n`
        };
      },
      log: (level, name, data) => {
        const line = `[church-contact] ${name} ${JSON.stringify(data)}`;
        if (level === 'error') {
          self.apos.util.error(line);
        } else {
          self.apos.util.info(line);
        }
      }
    });
  },
  handlers(self) {
    return {
      'apostrophe:modulesRegistered': {
        async createIndexes() {
          // Counts for the rate limit only; gone after a day.
          await self.attempts.createIndex({ at: 1 }, { expireAfterSeconds: 86400 });
          await self.attempts.createIndex({ kind: 1, key: 1, at: 1 });
        }
      }
    };
  },
  routes(self) {
    return {
      get: {
        [PATH]: async (req, res) => {
          if (!self.isOn()) {
            return res.status(404).send('Not found');
          }
          return self.page(req, { contact: self.formData(req) });
        }
      },
      post: {
        [PATH]: async (req, res) => {
          if (!self.isOn()) {
            return res.status(404).send('Not found');
          }
          const body = req.body || {};
          const field = key => (typeof body[key] === 'string' ? body[key] : '');
          const result = await self.form.submit({
            name: field('name'),
            email: field('email'),
            message: field('message'),
            website: field('website'),
            token: field('token')
          }, { ip: req.ip });
          const status = {
            invalid: 400,
            limited: 429,
            failed: 502
          }[result.status] || 200;
          return self.page(req, {
            contact: {
              ...self.formData(req),
              state: result.status,
              errors: result.errors || {},
              values: result.status === 'sent' ? {} : (result.values || {})
            }
          }, status);
        }
      }
    };
  },
  methods(self) {
    return {
      isOn() {
        const settings = self.apos.modules['church-site'].options.site.contactForm || {};
        return Boolean(settings.to);
      },
      // What the form partial needs: a fresh token, the limits, the office
      // phone for the failure message.
      formData(req) {
        const info = self.apos.modules['church-site'].info(req.data && req.data.global);
        return {
          action: `${req.prefix || ''}${PATH}`,
          token: self.form.issueToken(),
          maxMessage: self.form.config.maxMessage,
          maxName: self.form.config.maxName,
          phone: info.phone || '',
          phoneHref: info.phoneHref || '',
          errors: {},
          values: {}
        };
      },
      async page(req, data, status = 200) {
        req.res.set('Cache-Control', 'no-store');
        req.res.status(status);
        return self.sendPage(req, 'contact', data);
      }
    };
  }
};
