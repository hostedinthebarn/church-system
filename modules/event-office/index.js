// The office's calendar editor (LGC-118): a month and week calendar at
// /calendar/edit where the office adds, edits, cancels and deletes events the
// way Google Calendar works, instead of through Apostrophe's events manager.
// Edits to a repeating event ask "this event / this and following / all
// events". Everything goes through the event module (editSeries, insert,
// publish), so the feeds, the bulletin, the top-up and the MCP connector see
// the same records. The Apostrophe admin still works as a fallback.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { instantToLocal } = require('@church-system/calendar-logic');
const office = require('../../lib/event-office.js');
const permissions = require('../../lib/event-permissions.js');
const notice = require('../../lib/group-notice.js');
const slotRules = require('../../lib/event-slots.js');
const { formatDate } = require('../../lib/dates.js');

const PAGE = '/calendar/edit';
const RANGE_LIMIT = 2000;
const CLIENT = fs.readFileSync(path.join(__dirname, 'lib', 'client.js'), 'utf8');

// Words the page's script shows, from the church i18n namespace.
const STRINGS = [
  'evoToday', 'evoMonth', 'evoWeek', 'evoPrev', 'evoNext', 'evoNew', 'evoMore',
  'evoTitle', 'evoDate', 'evoEndDate', 'evoAllDay', 'evoStart', 'evoEnd', 'evoPlace',
  'evoDescription', 'evoMoreInfo', 'evoMoreInfoHelp', 'evoPublic', 'evoMembers', 'evoRegular', 'evoRegularHelp',
  'evoAnnounceFrom', 'evoAnnounceHelp', 'evoRepeat', 'evoRepeatNone', 'evoRepeatWeekly',
  'evoRepeatMonthly', 'evoEnds', 'evoEndsNever', 'evoEndsOn', 'evoEndsAfter', 'evoTimes',
  'evoMoreOptions', 'evoFewerOptions', 'evoSave', 'evoCancelForm', 'evoClose', 'evoEdit',
  'evoCancelEvent', 'evoRestore', 'evoDelete', 'evoPublish', 'evoDraft', 'evoCancelled',
  'evoChanged', 'evoPostponed', 'evoRepeats', 'evoScopeTitleEdit', 'evoScopeTitleCancel',
  'evoScopeTitleDelete', 'evoScopeThis', 'evoScopeFollowing', 'evoScopeAll', 'evoOk',
  'evoDeleteConfirm', 'evoSaved', 'evoFailed', 'evoDayLabel', 'evoAddOn', 'evoMoreCount',
  'evoRepeatFixed', 'evoAdmin', 'evoLoading', 'evoNth1', 'evoNth2', 'evoNth3', 'evoNth4',
  'evoNthLast', 'evoMembersTag', 'evoWhoSees', 'evoForGroup', 'evoForGroupNone',
  'evoForGroupHelp', 'evoNotify', 'evoNotifyTitle', 'evoNotifyHow', 'evoNotifyEmail',
  'evoNotifyText', 'evoNotifyApp', 'evoComingSoon', 'evoNotifyWho', 'evoNotifySend',
  'evoNotifySent', 'evoNotifyAgain', 'evoNotifyLast', 'evoNotifyNone', 'evoNotifyPreview',
  'evoNotifyDraft', 'evoNotifyDone', 'evoNotifyRefused', 'evoRsvp', 'evoRsvpHelp',
  'evoTabDetails', 'evoTabRsvps', 'evoRsvpComing', 'evoRsvpNotComing', 'evoRsvpWaiting',
  'evoRsvpPeople', 'evoRsvpNone', 'evoRsvpName', 'evoRsvpAnswer', 'evoRsvpCount',
  'evoRsvpNote', 'evoRsvpYes', 'evoRsvpNo', 'evoRsvpNoAnswer', 'evoRsvpTotals',
  'evoRsvpInEmail', 'evoSlots', 'evoSlotsHelp', 'evoSlotName', 'evoSlotCount', 'evoSlotAdd',
  'evoSlotRemove', 'evoSlotFilled', 'evoSlotOffered', 'evoSlotRemovePerson', 'evoSlotMoveTo',
  'evoSlotMove', 'evoSlotPromote', 'evoSlotSheet', 'evoSlotPaper', 'evoSlotPaperPerson',
  'evoSlotPaperSlot', 'evoSlotPaperAdd', 'evoSlotNobody'
];

module.exports = {
  options: {
    alias: 'eventOffice',
    // The RSVP page is a plain form; its unguessable link is the key.
    csrfExceptions: [ '/rsvp/*' ]
  },
  async init(self) {
    // One row per send: which event, which group, by whom, how many (LGC-123).
    self.notices = self.apos.db.collection('churchEventNotices');
    // One row per person asked to RSVP to an event, keyed by their link's token.
    self.rsvps = self.apos.db.collection('churchRsvps');
    await self.rsvps.createIndex({
      eventId: 1,
      personId: 1
    }, { unique: true });
    // One row per person per slot (LGC-174): filled, or offered when it was full.
    self.slotSignups = self.apos.db.collection('churchSlotSignups');
    await self.slotSignups.createIndex({
      eventId: 1,
      slotId: 1,
      rsvpId: 1
    }, { unique: true });
  },
  methods(self) {
    const draftReq = req => req.clone({
      mode: 'draft',
      seriesEditing: true
    });
    return {
      // What the signed-in person may do with events (LGC-173): the office,
      // a member-editor, a group leader, or nothing. Read fresh every time.
      async actor(req) {
        return self.apos.churchRoles ? self.apos.churchRoles.actorFor(req.user) : permissions.NONE;
      },
      // The page is for the office, member-editors and group leaders; anyone
      // else doesn't learn it exists.
      async allowed(req, res) {
        if (permissions.canUseEditor(await self.actor(req))) {
          return true;
        }
        res.status(req.user ? 403 : 404).send('Not found');
        return false;
      },
      // The request to save and read with. The office's own is used as it is.
      // For anyone else it is a system request that carries the person as
      // `actingUser`, so the guards in church-roles judge them, the audit says
      // who it was, and Apostrophe's own permissions don't get in the way.
      sys(req, actor) {
        if (actor.office) {
          return req;
        }
        const r = self.apos.task.getReq({
          mode: 'draft',
          locale: req.locale || 'en'
        });
        r.actingUser = req.user;
        r.t = req.t;
        return r;
      },
      // Everything one action changes goes to the office in one email.
      together(fn) {
        return self.apos.churchRoles ? self.apos.churchRoles.together(fn) : fn();
      },
      deny(message = 'You may not do that.') {
        return self.apos.error('forbidden', message);
      },
      today() {
        return instantToLocal(new Date()).date;
      },
      // Every group, for the "For group" choice: id, name, type.
      async groups() {
        const docs = await self.apos.doc.db.find({
          type: 'group',
          archived: { $ne: true }
        }).sort({ title: 1 }).toArray();
        const byId = new Map();
        for (const doc of docs) {
          const id = doc.aposDocId || doc._id;
          if (!byId.has(id) || doc.aposMode === 'published') {
            byId.set(id, {
              id,
              title: doc.title,
              groupType: doc.groupType || 'fellowship',
              membersIds: doc.membersIds || []
            });
          }
        }
        return [ ...byId.values() ];
      },
      async group(id) {
        return id ? (await self.groups()).find(group => group.id === id) || null : null;
      },
      // The occurrences that touch [from, to], drafts included, in the shape
      // the page draws, with each one's group name and last email to it.
      async range(req, from, to) {
        const actor = await self.actor(req);
        const pieces = await self.apos.event.find(self.sys(req, actor).clone({ mode: 'draft' }), {
          startDate: { $lte: to },
          endDate: { $gte: from }
        }).sort({
          startDate: 1,
          start: 1
        }).limit(RANGE_LIMIT).toArray();
        const names = new Map((await self.groups()).map(group => [ group.id, group.title ]));
        const ids = pieces.filter(piece => piece.forGroup).map(piece => piece.aposDocId);
        const last = new Map();
        if (ids.length) {
          const rows = await self.notices.find({ eventId: { $in: ids } }).sort({ at: 1 }).toArray();
          for (const row of rows) {
            last.set(row.eventId, {
              at: row.at,
              sent: row.sent,
              by: row.by
            });
          }
        }
        return pieces.map(piece => ({
          ...self.shape(piece, actor),
          groupName: (piece.forGroup && names.get(piece.forGroup)) || '',
          lastNotice: last.get(piece.aposDocId) || null
        }))
          // Someone who can't edit an event sees it only once it is published.
          .filter(event => actor.office || event.published || event.can.edit);
      },
      // The form's group, checked: empty, or a group that exists.
      async checkGroup(fields) {
        if (fields.forGroup && !(await self.group(fields.forGroup))) {
          throw new office.FormError('forGroup', 'That group is gone. Pick another.');
        }
      },
      shape(piece, actor = permissions.OFFICE) {
        const hhmm = value => (value ? String(value).slice(0, 5) : '');
        return {
          id: piece._id,
          title: piece.title,
          startDate: piece.startDate,
          endDate: piece.endDate || piece.startDate,
          allDay: Boolean(piece.allDay),
          startTime: piece.allDay ? '' : hhmm(piece.startTime),
          endTime: piece.allDay ? '' : hhmm(piece.endTime),
          place: piece.place || '',
          description: piece.description || '',
          moreInfoUrl: piece.moreInfoUrl || '',
          publicEvent: piece.publicEvent !== false,
          regularService: Boolean(piece.regularService),
          forGroup: piece.forGroup || '',
          rsvp: Boolean(piece.rsvp),
          slots: (piece.slots || []).map(slot => ({
            id: slot._id,
            name: slot.name,
            count: slot.count
          })),
          announceFrom: piece.announceFrom || '',
          status: piece.status || 'scheduled',
          series: Boolean(piece.eventGroupId),
          repeat: piece.eventGroupId
            ? {
              pattern: piece.repeatPattern || 'weekly',
              ends: piece.repeatEnds || 'never',
              until: piece.repeatUntil || '',
              count: piece.repeatCount || null
            }
            : null,
          published: Boolean(piece.lastPublishedAt),
          can: permissions.capabilities(actor, piece),
          url: piece._url || null
        };
      },
      async opened(req, id) {
        const piece = typeof id === 'string'
          ? await self.apos.event.findOneForEditing(draftReq(req), { _id: id })
          : null;
        if (!piece) {
          throw self.apos.error('notfound', 'That event is gone. Reload the page.');
        }
        return piece;
      },
      // A new event, published straight away (the office is the publisher).
      // Publishing the first occurrence publishes the rest of a series.
      async create(req, body) {
        const actor = await self.actor(req);
        if (!permissions.canUseEditor(actor)) {
          throw self.deny();
        }
        const fields = office.readForm(body);
        await self.checkGroup(fields);
        // Someone who leads exactly one group and can't edit any event just
        // makes events for it; with several they pick (the guard insists).
        if (!actor.office && !actor.eventEditor && !fields.forGroup && actor.led.length === 1) {
          fields.forGroup = actor.led[0];
        }
        const reason = permissions.refusal(actor, null, fields);
        if (reason) {
          throw self.deny(reason);
        }
        return self.together(async () => {
          const r = self.sys(req, actor).clone({ mode: 'draft' });
          const piece = await self.apos.event.insert(r, {
            ...self.apos.event.newInstance(),
            ...fields
          });
          await self.apos.event.publish(r, piece);
          return piece;
        });
      },
      // The occurrences a scope reaches from `piece`, earliest first.
      async reach(req, piece, scope) {
        if (!piece.eventGroupId || scope === 'this') {
          return [ piece ];
        }
        const all = await self.apos.event.seriesOf(draftReq(req), piece.eventGroupId);
        if (scope === 'all') {
          return all;
        }
        return all.filter(o => o.start >= piece.start);
      },
      // `changes` through editSeries; "all" is "following" from the first one.
      async applyChanges(req, piece, scope, changes) {
        let at = piece;
        let editScope = scope;
        if (scope === 'all') {
          at = (await self.reach(req, piece, 'all'))[0] || piece;
          editScope = 'following';
        }
        return self.apos.event.editSeries(req, at._id, editScope, changes, { publish: true });
      },
      // An edit. Without a scope a repeating event answers with the choices,
      // so the page can ask.
      async edit(req, id, scope, body) {
        const actor = await self.actor(req);
        const r = self.sys(req, actor);
        const piece = await self.opened(r, id);
        if (!permissions.canEditEvent(actor, piece)) {
          throw self.deny('You may not change this event.');
        }
        const form = office.readForm(body, { withRepeat: false });
        await self.checkGroup(form);
        const changes = office.changesFrom(piece, form);
        if (!Object.keys(changes).length) {
          return { changed: 0 };
        }
        // Asked before the time pair is filled in below, so a time change alone
        // still offers "following" and "all".
        const scopes = office.scopesFor(piece, changes);
        if ('allDay' in changes || 'startTime' in changes || 'endTime' in changes) {
          // The time pair travels together, so a switch to or from all day is whole.
          changes.startTime = form.startTime;
          changes.endTime = form.endTime;
          if ('allDay' in changes) {
            changes.allDay = form.allDay;
          }
        }
        if (!scopes.includes(scope)) {
          if (scopes.length === 1) {
            scope = scopes[0];
          } else {
            return { needsScope: scopes };
          }
        }
        const reason = permissions.refusal(actor, piece, {
          ...piece,
          ...changes
        });
        if (reason) {
          throw self.deny(reason);
        }
        const changed = await self.together(() => self.applyChanges(r, piece, scope, changes));
        return { changed: changed.length };
      },
      async setStatus(req, id, scope, status) {
        const actor = await self.actor(req);
        const r = self.sys(req, actor);
        const piece = await self.opened(r, id);
        if (!permissions.canEditEvent(actor, piece)) {
          throw self.deny('You may not change this event.');
        }
        const scopes = piece.eventGroupId ? [ 'this', 'following', 'all' ] : [ 'this' ];
        if (!scopes.includes(scope)) {
          if (scopes.length > 1) {
            return { needsScope: scopes };
          }
          scope = 'this';
        }
        const changed = await self.together(() => self.applyChanges(r, piece, scope, { status }));
        return { changed: changed.length };
      },
      // Delete moves to Apostrophe's archive (which unpublishes), so it can be
      // undone from the admin. "This and following" also ends the series the
      // day before, or the nightly top-up would fill it in again.
      async remove(req, id, scope) {
        const actor = await self.actor(req);
        if (!permissions.canDeleteEvent(actor)) {
          throw self.deny('Only the office deletes events.');
        }
        const piece = await self.opened(req, id);
        const scopes = piece.eventGroupId ? [ 'this', 'following', 'all' ] : [ 'this' ];
        if (!scopes.includes(scope)) {
          if (scopes.length > 1) {
            return { needsScope: scopes };
          }
          scope = 'this';
        }
        const r = draftReq(req);
        const going = await self.reach(req, piece, scope);
        for (const o of going) {
          o.archived = true;
          await self.apos.event.update(r, o);
        }
        if (scope === 'following') {
          const until = office.dayBefore(piece.ruleDate || piece.startDate);
          const kept = (await self.apos.event.seriesOf(r, piece.eventGroupId)).filter(o => !o.archived);
          for (const o of kept) {
            o.repeatEnds = 'until';
            o.repeatUntil = until;
            if (o.seriesRule) {
              o.seriesRule = JSON.stringify({
                ...JSON.parse(o.seriesRule),
                until
              });
            }
            const saved = await self.apos.event.update(r, o);
            if (await self.apos.event.hasPublished(saved)) {
              await self.apos.event.publish(r, saved);
            }
          }
        }
        return { changed: going.length };
      },
      // A draft (one Claude saved through the connector, say) goes live; a
      // series goes live whole.
      async publishEvent(req, id) {
        const actor = await self.actor(req);
        const sys = self.sys(req, actor);
        const piece = await self.opened(sys, id);
        if (!permissions.canEditEvent(actor, piece)) {
          throw self.deny('You may not change this event.');
        }
        const r = draftReq(sys);
        const all = piece.eventGroupId ? await self.apos.event.seriesOf(r, piece.eventGroupId) : [ piece ];
        for (const o of all) {
          await self.apos.event.publish(r, o);
        }
        return { changed: all.length };
      },
      // Email the event's group about it (LGC-123). Text and app notices are
      // "coming soon" on the page; only email is sent. Returns the counts.
      async notify(req, id) {
        const actor = await self.actor(req);
        const piece = await self.opened(self.sys(req, actor), id);
        // Only the group's own leader (or the office) writes to the group.
        if (!permissions.canNotify(actor, piece)) {
          throw self.deny('Only the group\'s leader sends its notice.');
        }
        if (!piece.lastPublishedAt) {
          throw self.apos.error('invalid', 'Publish the event first, so the link in the email works.');
        }
        const group = await self.group(piece.forGroup);
        if (!group) {
          throw self.apos.error('invalid', 'This event isn\'t for a group. Edit it and pick one first.');
        }
        const people = await self.apos.doc.db.find({
          type: 'person',
          aposDocId: { $in: group.membersIds },
          aposMode: { $in: [ 'published', null ] }
        }).toArray();
        const { to, skipped } = notice.recipientsOf(people);
        const data = notice.noticeData({
          event: piece,
          group,
          site: self.siteName(),
          when: self.whenText(req, piece),
          url: await self.eventUrl(req, piece)
        });
        const t = (key, values) => self.apos.i18n.i18next.t(key, {
          lng: req.locale || 'en',
          interpolation: { escapeValue: false },
          ...values
        });
        const mailer = self.apos.churchSignin && self.apos.churchSignin.mailer;
        if (!mailer) {
          throw new Error('No mailer configured');
        }
        let sent = 0;
        let refused = 0;
        for (const person of to) {
          const rsvpUrl = piece.rsvp ? await self.rsvpUrl(req, piece, person) : '';
          const result = await mailer.send(notice.message(person, data, t, rsvpUrl));
          if (result.sent) {
            sent++;
          } else {
            refused++;
          }
        }
        const row = {
          eventId: piece.aposDocId,
          groupId: group.id,
          groupName: group.title,
          channel: 'email',
          at: new Date().toISOString(),
          by: (req.user && (req.user.title || req.user.username)) || '',
          sent,
          refused,
          skipped
        };
        await self.notices.insertOne(row);
        self.apos.util.info(`event-office: emailed group ${group.id} about ${piece.aposDocId}: ${sent} sent, ${refused} refused`);
        return {
          ok: true,
          sent,
          refused,
          skipped,
          group: group.title
        };
      },
      // The person's own RSVP link for the event: made once, the same on a resend.
      async rsvpUrl(req, piece, person) {
        const name = [ person.preferredName || person.firstName, person.lastName ].filter(Boolean).join(' ');
        await self.rsvps.updateOne({
          eventId: piece.aposDocId,
          personId: person._id
        }, {
          $setOnInsert: {
            _id: crypto.randomBytes(24).toString('base64url'),
            eventId: piece.aposDocId,
            personId: person._id,
            answer: null,
            createdAt: new Date().toISOString()
          },
          $set: { name }
        }, { upsert: true });
        const row = await self.rsvps.findOne({
          eventId: piece.aposDocId,
          personId: person._id
        });
        const signin = self.apos.churchSignin;
        return (signin && signin.absoluteUrl(req, `/rsvp/${row._id}`)) || '';
      },
      async rsvpList(req, id) {
        const actor = await self.actor(req);
        const piece = await self.opened(self.sys(req, actor), id);
        if (!permissions.canEditEvent(actor, piece) && !permissions.canNotify(actor, piece)) {
          throw self.deny();
        }
        const rows = await self.rsvps.find({ eventId: piece.aposDocId }).toArray();
        return {
          ...notice.summarize(rows),
          slots: slotRules.slotView(piece.slots, await self.signupsFor(piece.aposDocId), { organiser: true }),
          paper: actor.office
        };
      },
      // ---- sign-up slots (LGC-174) ------------------------------------------
      signupsFor(eventId) {
        return self.slotSignups.find({ eventId }).toArray();
      },
      // The event and the actor, for someone who organises it: the office, or
      // whoever may edit it or write to its group. Anyone else is refused.
      async organiserOf(req, id) {
        const actor = await self.actor(req);
        const piece = await self.opened(self.sys(req, actor), id);
        if (!permissions.canEditEvent(actor, piece) && !permissions.canNotify(actor, piece)) {
          throw self.deny();
        }
        return {
          actor,
          piece
        };
      },
      // One audit entry for a set of slot changes. `who` stands in for the
      // signed-in user when the change came through someone's RSVP link.
      async auditSlots(req, piece, lines, who = null) {
        if (!lines.length || !self.apos.churchAudit) {
          return;
        }
        await self.apos.churchAudit.record(who ? { actingUser: who } : req, 'update', {
          type: 'event-slots',
          _id: piece.aposDocId,
          title: piece.title
        }, lines.map(line => ({
          field: 'slots',
          old: line.old || null,
          new: line.new || null
        })));
      },
      // Sets `row`'s sign-ups on `piece` to exactly `wanted` (slot ids):
      // drops the others, and takes each new one first come, first served,
      // as an offer once the slot is full. Returns the slot names taken,
      // offered and dropped.
      async applySlots(req, piece, row, wanted, who = null) {
        const slots = piece.slots || [];
        const eventId = piece.aposDocId;
        const { add, drop } = slotRules.plan(await self.signupsFor(eventId), row._id, wanted);
        const nameOf = id => (slots.find(slot => slot._id === id) || {}).name || '';
        const out = {
          taken: [],
          offered: [],
          dropped: []
        };
        const lines = [];
        for (const signup of drop) {
          await self.slotSignups.deleteOne({ _id: signup._id });
          out.dropped.push(nameOf(signup.slotId));
          lines.push({ old: `${nameOf(signup.slotId)}: ${row.name} (${signup.state})` });
        }
        for (const slotId of add) {
          const slot = slots.find(item => item._id === slotId);
          const doc = {
            _id: self.apos.util.generateId(),
            eventId,
            slotId,
            rsvpId: row._id,
            personId: row.personId,
            name: row.name,
            state: slotRules.placeFor(slot, await self.signupsFor(eventId)),
            at: new Date().toISOString()
          };
          try {
            await self.slotSignups.insertOne(doc);
          } catch (error) {
            // The same form sent twice: the first one counts.
            if (error.code === 11000) {
              continue;
            }
            throw error;
          }
          if (doc.state === 'filled') {
            // Two people took the last place at once: the later becomes an offer.
            const late = slotRules.overflow(slot, await self.signupsFor(eventId));
            if (late.length) {
              await self.slotSignups.updateMany({ _id: { $in: late } }, { $set: { state: 'offered' } });
              if (late.includes(doc._id)) {
                doc.state = 'offered';
              }
            }
          }
          out[doc.state === 'filled' ? 'taken' : 'offered'].push(slot.name);
          lines.push({ new: `${slot.name}: ${row.name} (${doc.state})` });
        }
        await self.auditSlots(req, piece, lines, who);
        return out;
      },
      // The person behind an RSVP row, if they may be emailed (an adult with
      // an address, as for the group's email); null otherwise.
      async mailablePerson(personId) {
        const person = personId && await self.apos.doc.db.findOne({ _id: personId });
        const { to } = notice.recipientsOf(person ? [ person ] : []);
        return to[0] || null;
      },
      i18nT(req) {
        return (key, values) => self.apos.i18n.i18next.t(key, {
          lng: req.locale || 'en',
          interpolation: { escapeValue: false },
          ...values
        });
      },
      mailer() {
        const mailer = self.apos.churchSignin && self.apos.churchSignin.mailer;
        if (!mailer) {
          throw new Error('No mailer configured');
        }
        return mailer;
      },
      // Decision 8a: what they signed up for, with their link to change it.
      async confirmSlots(req, piece, row, result) {
        if (!result.taken.length && !result.offered.length) {
          return false;
        }
        const person = await self.mailablePerson(row.personId);
        if (!person) {
          return false;
        }
        const t = self.i18nT(req);
        const sent = await self.mailer().send(slotRules.confirmation(person, {
          title: piece.title,
          when: self.whenText(req, piece),
          place: piece.place || '',
          site: self.siteName(),
          taken: result.taken,
          offered: result.offered,
          rsvpUrl: self.apos.churchSignin.absoluteUrl(req, `/rsvp/${row._id}`)
        }, t));
        return Boolean(sent && sent.sent);
      },
      // Decision 8b: a new date, time or place, or a cancellation, to everyone
      // who answered yes or no (slot holders among them); never to someone who
      // didn't answer. Called after `published` goes live.
      async tellAnswerers(req, published, kind) {
        const rows = await self.rsvps.find({
          eventId: published.aposDocId,
          answer: { $in: [ 'yes', 'no' ] }
        }).toArray();
        if (!rows.length) {
          return { sent: 0 };
        }
        const signups = await self.signupsFor(published.aposDocId);
        const names = new Map((published.slots || []).map(slot => [ slot._id, slot.name ]));
        const t = self.i18nT(req);
        let sent = 0;
        for (const row of rows) {
          const person = await self.mailablePerson(row.personId);
          if (!person) {
            continue;
          }
          const result = await self.mailer().send(slotRules.changeNotice(person, {
            kind,
            title: published.title,
            when: self.whenText(req, published),
            place: published.place || '',
            site: self.siteName(),
            slots: signups.filter(s => s.rsvpId === row._id && s.state === 'filled').map(s => names.get(s.slotId)).filter(Boolean),
            rsvpUrl: self.apos.churchSignin.absoluteUrl(req, `/rsvp/${row._id}`)
          }, t));
          if (result && result.sent) {
            sent++;
          }
        }
        self.apos.util.info(`event-office: told ${sent} RSVP answers that ${published.aposDocId} was ${kind}`);
        return { sent };
      },
      // The organiser's buttons: remove someone, move them to a slot (their
      // own, to turn an offer into a place), or, for the office, a paper
      // sign-up for a person.
      async slotAction(req, body) {
        const { actor, piece } = await self.organiserOf(req, body.id);
        const slots = piece.slots || [];
        const action = self.apos.launder.select(body.action, [ 'remove', 'move', 'paper' ], null);
        const slot = slots.find(item => item._id === body.slotId);
        if (action === 'paper') {
          if (!actor.office) {
            throw self.deny('Only the office enters paper sign-ups.');
          }
          return self.paperSignup(req, piece, slot, body.personId);
        }
        const signup = typeof body.signupId === 'string' && await self.slotSignups.findOne({
          _id: body.signupId,
          eventId: piece.aposDocId
        });
        if (!signup) {
          throw self.apos.error('notfound', 'That sign-up is gone. Reload the page.');
        }
        if (action === 'remove') {
          await self.slotSignups.deleteOne({ _id: signup._id });
          const was = slots.find(item => item._id === signup.slotId);
          await self.auditSlots(req, piece, [ { old: `${was ? was.name : ''}: ${signup.name} (${signup.state})` } ]);
          return { ok: true };
        }
        if (action !== 'move' || !slot) {
          throw self.apos.error('invalid', 'Pick a slot.');
        }
        if (slot._id !== signup.slotId && await self.slotSignups.findOne({
          eventId: piece.aposDocId,
          slotId: slot._id,
          rsvpId: signup.rsvpId
        })) {
          throw self.apos.error('invalid', 'They are already down for that slot.');
        }
        const others = (await self.signupsFor(piece.aposDocId)).filter(s => s._id !== signup._id);
        if (slotRules.placeFor(slot, others) !== 'filled') {
          throw self.apos.error('invalid', 'That slot is full. Remove someone first.');
        }
        await self.slotSignups.updateOne({ _id: signup._id }, {
          $set: {
            slotId: slot._id,
            state: 'filled',
            at: new Date().toISOString()
          }
        });
        const from = slots.find(item => item._id === signup.slotId);
        await self.auditSlots(req, piece, [ {
          old: `${from ? from.name : ''}: ${signup.name} (${signup.state})`,
          new: `${slot.name}: ${signup.name} (filled)`
        } ]);
        return { ok: true };
      },
      // Decision 9: the office enters a sign-up from the paper sheet. The
      // person gets an RSVP row (and their link) if they had none, counts as
      // coming, and is sent the confirmation if they can be emailed.
      async paperSignup(req, piece, slot, personId) {
        if (!slot) {
          throw self.apos.error('invalid', 'Pick a slot.');
        }
        const person = typeof personId === 'string' && await self.apos.doc.db.findOne({
          _id: personId,
          type: 'person',
          archived: { $ne: true }
        });
        if (!person) {
          throw self.apos.error('invalid', 'Pick a person.');
        }
        await self.rsvpUrl(req, piece, person);
        const row = await self.rsvps.findOne({
          eventId: piece.aposDocId,
          personId: person._id
        });
        if (row.answer !== 'yes') {
          row.answer = 'yes';
          row.count = 1;
          await self.rsvps.updateOne({ _id: row._id }, {
            $set: {
              answer: 'yes',
              count: 1,
              answeredAt: new Date().toISOString()
            }
          });
        }
        const held = (await self.signupsFor(piece.aposDocId)).filter(s => s.rsvpId === row._id).map(s => s.slotId);
        const result = await self.applySlots(req, piece, row, [ ...new Set([ ...held, slot._id ]) ]);
        const emailed = await self.confirmSlots(req, piece, row, result);
        return {
          ok: true,
          ...result,
          emailed
        };
      },
      // The people the office can pick for a paper sign-up: names only.
      async paperPeople(req) {
        const actor = await self.actor(req);
        if (!actor.office) {
          throw self.deny();
        }
        const people = await self.apos.doc.db.find({
          type: 'person',
          aposMode: { $in: [ 'published', null ] },
          archived: { $ne: true }
        }).project({
          firstName: 1,
          preferredName: 1,
          lastName: 1
        }).toArray();
        return people.map(person => ({
          id: person._id,
          name: [ person.preferredName || person.firstName, person.lastName ].filter(Boolean).join(' ')
        })).sort((a, b) => a.name.localeCompare(b.name));
      },
      // The answer page's facts, or null for a link that doesn't match.
      async rsvpPage(req, token) {
        if (typeof token !== 'string' || !/^[\w-]{20,60}$/.test(token)) {
          return null;
        }
        const row = await self.rsvps.findOne({ _id: token });
        if (!row) {
          return null;
        }
        const piece = await self.apos.event.find(req.clone({ mode: 'published' }), { aposDocId: row.eventId })
          .permission(false).toObject();
        if (!piece) {
          return null;
        }
        const ended = (piece.endDate || piece.startDate) < self.today();
        return {
          piece,
          slots: slotRules.slotView(piece.slots, await self.signupsFor(piece.aposDocId), { rsvpId: row._id }),
          row,
          event: {
            title: piece.title,
            when: self.whenText(req, piece),
            place: piece.place || '',
            description: piece.description || '',
            moreInfo: self.apos.event.moreInfoLink(piece, req.data && req.data.origin),
            cancelled: piece.status === 'cancelled'
          },
          open: Boolean(piece.rsvp) && piece.status !== 'cancelled' && !ended,
          ended
        };
      },
      siteName() {
        const site = self.apos.modules['church-site'];
        return (site && site.options.site && site.options.site.name) || '';
      },
      timeZone() {
        const site = self.apos.modules['church-site'];
        return site && site.options.site && site.options.site.timeZone;
      },
      // "Saturday, December 12, 2026, 7:00 AM – 8:30 AM", in the reader's locale.
      whenText(req, piece) {
        const locale = req.locale || 'en';
        const days = piece.endDate && piece.endDate > piece.startDate
          ? `${formatDate(piece.startDate, 'long', locale)} – ${formatDate(piece.endDate, 'long', locale)}`
          : formatDate(piece.startDate, 'long', locale);
        if (piece.allDay || !piece.startTime) {
          return days;
        }
        const clock = value => {
          const [ h, m ] = String(value).split(':').map(Number);
          return new Intl.DateTimeFormat(locale, {
            timeZone: 'UTC',
            hour: 'numeric',
            minute: '2-digit'
          }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
        };
        return piece.endTime ? `${days}, ${clock(piece.startTime)} – ${clock(piece.endTime)}` : `${days}, ${clock(piece.startTime)}`;
      },
      async eventUrl(req, piece) {
        const published = await self.apos.event.find(req.clone({ mode: 'published' }), { aposDocId: piece.aposDocId })
          .permission(false).toObject();
        const url = published && published._url;
        if (!url) {
          return '';
        }
        if (/^https?:\/\//.test(url)) {
          return url;
        }
        const signin = self.apos.churchSignin;
        return (signin && signin.absoluteUrl(req, url)) || '';
      },
      strings(req) {
        const out = {};
        for (const key of STRINGS) {
          out[key] = req.t(`church:${key}`);
        }
        return out;
      }
    };
  },
  routes(self) {
    const safe = fn => async (req, res) => {
      if (!(await self.allowed(req, res))) {
        return;
      }
      try {
        await fn(req, res);
      } catch (error) {
        const status = {
          invalid: 400,
          notfound: 404,
          forbidden: 403
        }[error.name] || 500;
        if (status === 500) {
          self.apos.util.error(error);
        }
        res.status(status).json({
          message: status === 500 ? 'Something went wrong.' : (error.data && error.data.message) || error.message,
          field: error.field || null
        });
      }
    };
    const body = req => req.body || {};
    // The RSVP page: anyone with the link, no sign-in. GET only shows the
    // form, so a mail scanner opening the link answers nothing.
    const rsvpPage = async (req, res, extra = {}) => {
      const page = await self.rsvpPage(req, req.params.token);
      res.set('Cache-Control', 'no-store');
      res.set('X-Robots-Tag', 'noindex');
      if (!page) {
        res.status(404);
        return self.sendPage(req, 'rsvp', { missing: true });
      }
      const { piece, ...facts } = page;
      // Ticked: what they just sent, or else the slots they hold.
      const ticked = extra.chosen || facts.slots.filter(slot => slot.mine).map(slot => slot.id);
      return self.sendPage(req, 'rsvp', {
        ...facts,
        slots: facts.slots.map(slot => ({
          ...slot,
          checked: ticked.includes(slot.id)
        })),
        partyMax: notice.PARTY_MAX,
        noteMax: notice.NOTE_MAX,
        ...extra
      });
    };
    // Whoever answers through the link, for the audit.
    const linkUser = row => ({
      _id: row.personId,
      username: 'rsvp-link',
      title: row.name
    });
    const scopeOf = req => self.apos.launder.select(body(req).scope, [ 'this', 'following', 'all' ], null);
    return {
      get: {
        [PAGE]: safe(async (req, res) => {
          res.set('Cache-Control', 'no-store');
          const actor = await self.actor(req);
          const choices = permissions.groupChoices(actor, await self.groups());
          return self.sendPage(req, 'manage', {
            can: JSON.stringify({
              office: actor.office,
              eventEditor: actor.eventEditor,
              leader: actor.led.length > 0,
              groupNone: choices.none
            }),
            csrfName: self.apos.csrfCookieName,
            today: self.today(),
            strings: JSON.stringify(self.strings(req)),
            groups: JSON.stringify(choices.groups.map(group => ({
              id: group.id,
              title: group.title,
              groupType: group.groupType
            }))),
            locale: req.locale || 'en'
          });
        }),
        '/rsvp/:token': async (req, res) => {
          try {
            return await rsvpPage(req, res);
          } catch (error) {
            self.apos.util.error(error);
            return res.status(500).send('Something went wrong.');
          }
        },
        [`${PAGE}/rsvps`]: safe(async (req, res) => {
          res.set('Cache-Control', 'no-store');
          return res.json(await self.rsvpList(req, req.query.id));
        }),
        [`${PAGE}/people`]: safe(async (req, res) => {
          res.set('Cache-Control', 'no-store');
          return res.json({ people: await self.paperPeople(req) });
        }),
        // The sign-up sheet for the foyer table (decision 9), to print.
        [`${PAGE}/sheet`]: safe(async (req, res) => {
          const { piece } = await self.organiserOf(req, req.query.id);
          res.set('Cache-Control', 'no-store');
          return self.sendPage(req, 'sheet', {
            event: {
              title: piece.title,
              when: self.whenText(req, piece),
              place: piece.place || ''
            },
            rows: slotRules.sheetRows(piece.slots, await self.signupsFor(piece.aposDocId))
          });
        }),
        [`${PAGE}/client.js`]: (req, res) => {
          res.type('application/javascript').send(CLIENT);
        },
        [`${PAGE}/range`]: safe(async (req, res) => {
          const { from, to } = req.query;
          if (!office.isDate(from) || !office.isDate(to) || to < from) {
            throw self.apos.error('invalid', 'Bad range.');
          }
          res.set('Cache-Control', 'no-store');
          return res.json({ events: await self.range(req, from, to) });
        })
      },
      post: {
        '/rsvp/:token': async (req, res) => {
          try {
            const page = await self.rsvpPage(req, req.params.token);
            if (!page || !page.open) {
              return rsvpPage(req, res);
            }
            const sent = { ...body(req) };
            const chosen = slotRules.readChoice(sent, page.piece.slots);
            // Taking a slot is a yes (decision 4), for 1 if they hadn't said.
            if (![ 'yes', 'no' ].includes(sent.answer) && chosen.length) {
              sent.answer = 'yes';
              sent.count = sent.count || 1;
            }
            let answer;
            try {
              answer = notice.readRsvp(sent);
            } catch (error) {
              res.status(400);
              return rsvpPage(req, res, {
                error: error.message,
                field: error.field,
                typed: sent,
                chosen
              });
            }
            const row = page.row;
            // A no takes them out of every slot (decision 6), but only once
            // they've seen which ones and said so.
            const held = page.slots.filter(slot => slot.mine).map(slot => slot.name);
            if (answer.answer === 'no' && held.length && sent.confirmNo !== 'yes') {
              return rsvpPage(req, res, {
                confirmDrop: held,
                typed: sent,
                chosen: page.slots.filter(slot => slot.mine).map(slot => slot.id)
              });
            }
            const result = await self.applySlots(req, page.piece, row, answer.answer === 'no' ? [] : chosen, linkUser(row));
            await self.rsvps.updateOne({ _id: row._id }, {
              $set: {
                ...answer,
                answeredAt: new Date().toISOString()
              }
            });
            await self.confirmSlots(req, page.piece, row, result);
            return rsvpPage(req, res, {
              saved: answer.answer,
              result
            });
          } catch (error) {
            self.apos.util.error(error);
            return res.status(500).send('Something went wrong.');
          }
        },
        [`${PAGE}/create`]: safe(async (req, res) => {
          const piece = await self.create(req, body(req));
          return res.json({
            ok: true,
            id: piece._id
          });
        }),
        [`${PAGE}/update`]: safe(async (req, res) => {
          return res.json(await self.edit(req, body(req).id, scopeOf(req), body(req).event));
        }),
        [`${PAGE}/status`]: safe(async (req, res) => {
          const status = self.apos.launder.select(body(req).status, [ 'scheduled', 'cancelled' ], null);
          if (!status) {
            throw self.apos.error('invalid', 'Bad status.');
          }
          return res.json(await self.setStatus(req, body(req).id, scopeOf(req), status));
        }),
        [`${PAGE}/delete`]: safe(async (req, res) => {
          return res.json(await self.remove(req, body(req).id, scopeOf(req)));
        }),
        [`${PAGE}/publish`]: safe(async (req, res) => {
          return res.json(await self.publishEvent(req, body(req).id));
        }),
        [`${PAGE}/notify`]: safe(async (req, res) => {
          return res.json(await self.notify(req, body(req).id));
        }),
        [`${PAGE}/slot`]: safe(async (req, res) => {
          return res.json(await self.slotAction(req, body(req)));
        })
      }
    };
  }
};
