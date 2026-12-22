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
  'evoChanged', 'evoRepeats', 'evoScopeTitleEdit', 'evoScopeTitleCancel',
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
  'evoRsvpInEmail'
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
        return notice.summarize(rows);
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
      return self.sendPage(req, 'rsvp', {
        ...page,
        partyMax: notice.PARTY_MAX,
        noteMax: notice.NOTE_MAX,
        ...extra
      });
    };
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
            let answer;
            try {
              answer = notice.readRsvp(body(req));
            } catch (error) {
              res.status(400);
              return rsvpPage(req, res, {
                error: error.message,
                field: error.field,
                typed: body(req)
              });
            }
            await self.rsvps.updateOne({ _id: page.row._id }, {
              $set: {
                ...answer,
                answeredAt: new Date().toISOString()
              }
            });
            return rsvpPage(req, res, { saved: answer.answer });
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
        })
      }
    };
  }
};
