// Who may change events besides the office (LGC-173): a member-editor
// (person.eventEditor) and a group leader (group.leaders, fellowship groups
// only). The rules are in lib/event-permissions.js; this module is where they
// are enforced, so that every way in is covered the same: the calendar editor,
// Apostrophe's own API and the MCP all end in a save, and a save by one of
// these people has to pass here.
//
// - Events: the stored event decides (see event-permissions). Every change by
//   these people is written to the audit trail and the office is emailed.
// - Everything else: the MCP caps these people at contributor, which would
//   let them draft pages, bulletins and pictures. They may save events only.
// - The two permissions can be granted by the office only, whatever the route.
const { AsyncLocalStorage } = require('node:async_hooks');
const permissions = require('../../lib/event-permissions.js');
const roleChange = require('../../lib/role-change.js');
const rules = require('../../lib/rules.js');
const { canSignIn } = require('../../lib/signin.js');

const EVENT = '@apostrophecms/event';

module.exports = {
  options: { alias: 'churchRoles' },
  init(self) {
    self.pending = new WeakMap();
    self.batch = new AsyncLocalStorage();
  },
  handlers(self) {
    return {
      '@apostrophecms/doc-type:beforeSave': {
        async roles(req, doc) {
          const user = req.actingUser || req.user;
          if (!user) {
            return;
          }
          if (doc.type === 'group') {
            return self.guardGroup(req, doc, user);
          }
          if (doc.type === 'person') {
            return self.guardPerson(req, doc, user);
          }
          if (doc.type === EVENT) {
            return self.guardEvent(req, doc, user);
          }
          return self.guardOther(req, user);
        }
      },
      '@apostrophecms/doc-type:afterSave': {
        async roleAudit(req, doc) {
          if (doc.type !== EVENT || !self.pending.has(doc)) {
            return;
          }
          const { before } = self.pending.get(doc);
          self.pending.delete(doc);
          await self.changed(req, before, doc);
        }
      },
      '@apostrophecms/doc-type:beforeDelete': {
        async roles(req, doc) {
          const user = req.actingUser || req.user;
          if (!user || (doc.type !== EVENT && (req.actingUser || user.role !== 'contributor'))) {
            return;
          }
          const actor = await self.actorFor(user);
          if (!actor.office) {
            throw self.apos.error('forbidden', 'Only the office deletes.');
          }
        }
      }
    };
  },
  methods(self) {
    return {
      // What this signed-in user may do with events: { office, eventEditor,
      // led }. Read fresh from the person every time, so a removed permission
      // or an inactive person stops at once.
      async actorFor(user) {
        if (!user) {
          return permissions.NONE;
        }
        // An Apostrophe user the developers made (no church person behind
        // it) is staff.
        if (!user.personId) {
          return permissions.OFFICE;
        }
        const person = user.personId
          ? await self.apos.doc.db.findOne({
            type: 'person',
            _id: user.personId,
            archived: { $ne: true }
          })
          : null;
        if (!person || !canSignIn(person, rules.todayIso())) {
          return user.role === 'admin' ? permissions.OFFICE : permissions.NONE;
        }
        if (person.officeAdmin || user.role === 'admin') {
          return permissions.OFFICE;
        }
        const led = await self.apos.doc.db.find({
          type: 'group',
          archived: { $ne: true },
          groupType: 'fellowship',
          leadersIds: { $in: [ person._id, person.aposDocId ].filter(Boolean) }
        }).toArray();
        return permissions.actorFrom({
          eventEditor: person.eventEditor,
          led: led.map(group => group.aposDocId || group._id)
        });
      },

      // ---------- the guards ----------

      refuse(message) {
        return self.apos.error('forbidden', message);
      },
      async guardEvent(req, doc, user) {
        // The published copy is written only by publishing a draft that has
        // already passed.
        if (doc.aposMode === 'published' || (user.role === 'admin' && !req.actingUser)) {
          return;
        }
        const actor = await self.actorFor(user);
        if (actor.office) {
          return;
        }
        const before = await self.apos.doc.db.findOne({ _id: doc._id });
        if (!before) {
          // Nothing a new event carries from them can switch the Facebook post
          // on; and a leader's one group is filled in.
          doc.notifyFacebook = false;
          if (!doc.forGroup && !actor.eventEditor && actor.led.length === 1) {
            doc.forGroup = actor.led[0];
          }
        }
        const reason = permissions.refusal(actor, before, doc);
        if (reason) {
          throw self.refuse(reason);
        }
        self.pending.set(doc, { before });
      },
      // Anything but an event, from someone the MCP capped at contributor.
      async guardOther(req, user) {
        if (req.actingUser || user.role !== 'contributor' || !user.personId) {
          return;
        }
        const actor = await self.actorFor(user);
        if (!actor.office) {
          throw self.refuse('You may change events only.');
        }
      },
      // `eventEditor` is the office's to give.
      async guardPerson(req, doc, user) {
        if (user.role === 'admin' && !req.actingUser) {
          return;
        }
        const before = await self.apos.doc.db.findOne({ _id: doc._id });
        if (Boolean(before && before.eventEditor) === Boolean(doc.eventEditor)) {
          return;
        }
        if (!(await self.actorFor(user)).office) {
          throw self.refuse('Only the office can say who may edit events.');
        }
      },
      // Leaders: fellowship groups only, and the office's to give.
      async guardGroup(req, doc, user) {
        if (doc.groupType === 'serving' && (doc.leadersIds || []).length) {
          throw self.apos.error('invalid', 'Only fellowship groups have leaders. A serving group is managed by the office.');
        }
        if (user.role === 'admin' && !req.actingUser) {
          return;
        }
        const before = await self.apos.doc.db.findOne({ _id: doc._id });
        const ids = value => JSON.stringify([ ...(value || []) ].sort());
        if (ids(before && before.leadersIds) === ids(doc.leadersIds)) {
          return;
        }
        if (!(await self.actorFor(user)).office) {
          throw self.refuse('Only the office can choose a group\'s leaders.');
        }
      },

      // ---------- the audit trail and the office's email ----------

      // A saved change by one of these people: an audit entry now, and the
      // email, once for everything done in one request (see `together`).
      async changed(req, before, doc) {
        const changes = rules.diffFields(rules.storedFields(before), rules.storedFields(doc), rules.BOOKKEEPING);
        if (before && !changes.length) {
          return;
        }
        let action = before ? 'update' : 'create';
        if (before && before.status !== 'cancelled' && doc.status === 'cancelled') {
          action = 'cancel';
        }
        await self.apos.churchAudit.record(req, action, doc, changes);
        const entry = {
          action,
          title: doc.title,
          startDate: doc.startDate,
          changes
        };
        const store = self.batch.getStore();
        if (store) {
          store.entries.push(entry);
          store.who = req.actingUser || req.user;
          store.req = req;
          return;
        }
        await self.mailOffice(req, req.actingUser || req.user, [ entry ]);
      },
      // Runs `fn`; whatever events it changes go to the office in one email.
      async together(fn) {
        const store = {
          entries: [],
          who: null,
          req: null
        };
        try {
          return await self.batch.run(store, fn);
        } finally {
          if (store.entries.length) {
            await self.mailOffice(store.req, store.who, store.entries);
          }
        }
      },
      officeAddress() {
        const site = (self.apos.modules['church-site'] || { options: {} }).options.site || {};
        return (site.tasks && site.tasks.officeAddress) || (site.contact && site.contact.email) || '';
      },
      async mailOffice(req, who, entries) {
        try {
          const to = self.officeAddress();
          const mailer = self.apos.churchSignin && self.apos.churchSignin.mailer;
          if (!to || !mailer) {
            self.apos.util.warn('church-roles: no office address or mailer; the change was saved and audited, not mailed');
            return;
          }
          const groups = await self.apos.doc.db.find({
            type: 'group',
            archived: { $ne: true }
          }).toArray();
          const names = new Map(groups.map(group => [ group.aposDocId || group._id, group.title ]));
          const summary = roleChange.summarize(entries, names);
          const t = (key, values) => self.apos.i18n.i18next.t(key, {
            lng: 'en',
            interpolation: { escapeValue: false },
            ...values
          });
          const by = (who && (who.title || who.username)) || '';
          const values = {
            who: by,
            what: t(`church:roleChangeWhat${summary.action[0].toUpperCase()}${summary.action.slice(1)}`),
            title: summary.title,
            when: summary.startDate,
            more: summary.count > 1 ? t('church:roleChangeMore', { count: summary.count - 1 }) : '',
            details: summary.lines.join('\n'),
            url: self.editorUrl(req)
          };
          const result = await mailer.send({
            to,
            subject: t('church:roleChangeSubject', values),
            text: t('church:roleChangeBody', values)
          });
          if (!result.sent) {
            self.apos.util.warn(`church-roles: the office email was refused: ${result.reason}`);
          }
        } catch (error) {
          // Never block or undo the change for the sake of the email.
          self.apos.util.error(`church-roles: the office email failed: ${error.message}`);
        }
      },
      editorUrl(req) {
        const signin = self.apos.churchSignin;
        return (signin && req && signin.absoluteUrl(req, '/calendar/edit')) || '';
      }
    };
  }
};
