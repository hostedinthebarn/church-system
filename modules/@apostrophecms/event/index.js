// The church's additions to @apostrophecms/event (LGC-41, events-poc.md).
// `improve` changes the module in place, so the admin, the event pages and
// every query keep working on the one "event" type.
//
// What the stock module does and we replace:
// - Repeats. The stock module copies an event a fixed number of times, weekly
//   or on the same date each month. Ours expands a rule with
//   @church-system/calendar-logic: weekly, or monthly on the nth weekday,
//   ending after a count, on a date, or never (the nightly top-up keeps an
//   open series filled 12 months ahead).
// - Times. The stock module builds start and end in the server's time zone.
//   Ours are the church's wall-clock times (site timeZone) turned into UTC instants.
// - The series link. `eventGroupId` and `isClone` weren't schema fields, so
//   publishing lost them (SW-127). They are now, hidden and read-only.
//
// Each occurrence is its own record, grouped by eventGroupId. `ruleDate` is the
// date the repeat rule gave an occurrence, kept when one is moved so the
// top-up doesn't create it again.
const {
  firstOccurrences, ruleFor, instants, clock, dateProblem, endProblem
} = require('../../../lib/event-series.js');
const { googleCalendarUrl } = require('../../../lib/ical.js');
const {
  occurrencesToChange, topUp
} = require('@church-system/calendar-logic');
const { instantToLocal, localToInstant } = require('@church-system/calendar-logic');
const { timeZone } = require('../../../lib/time-zone.js');
const { addDays } = require('@church-system/calendar-logic/src/dates.js');
const rules = require('../../../lib/rules.js');
const { normalizeMoreInfoUrl, isOwnSite } = require('../../../lib/more-info.js');
const { slotKey, changeKind } = require('../../../lib/event-slots.js');

// What an editor may change on one or many occurrences. The date is only for
// "this one only": moving every later occurrence is a different rule.
const SERIES_FIELDS = [
  'title', 'description', 'moreInfoUrl', 'place', 'startTime', 'endTime', 'status',
  'publicEvent', 'regularService', 'notifyFacebook', 'announceFrom', 'forGroup', 'rsvp', 'slots'
];
const ONE_ONLY_FIELDS = [ 'startDate', 'endDate', 'allDay' ];
const RELATIONSHIPS = [ '_image', '_contact' ];
// Edits that make an occurrence "changed" when the office didn't say so.
const MOVING_FIELDS = [ 'startDate', 'startTime', 'endTime', 'place', 'allDay' ];

module.exports = {
  improve: '@apostrophecms/event',
  options: {
    alias: 'event',
    // The editor asks "this one only, or this and all after?" (LGC-64).
    components: {
      editorModal: 'AposEventEditor'
    }
  },
  fields(self) {
    return {
      add: {
        place: {
          type: 'string',
          label: 'church:eventPlace'
        },
        // A web address for more detail (LGC-135). Checked on every save by
        // lib/more-info.js: only full http(s) addresses are kept.
        moreInfoUrl: {
          type: 'string',
          label: 'church:eventMoreInfo',
          help: 'church:eventMoreInfoHelp'
        },
        // The group an event is for, a men's breakfast for the men's class
        // (LGC-123). The office can email the group about it from
        // /calendar/edit. Empty for a church-wide event.
        forGroup: {
          type: 'select',
          label: 'church:eventForGroup',
          help: 'church:eventForGroupHelp',
          choices: 'groupChoices'
        },
        // The group's email carries each person's own yes/no link, and the
        // organiser sees who is coming and how many (LGC-123).
        rsvp: {
          type: 'boolean',
          label: 'church:eventRsvp',
          help: 'church:eventRsvpHelp',
          def: false
        },
        // Sign-up slots (LGC-174): "Greeter" × 2, "Desserts" × 6. Each
        // occurrence has its own, copied from the series when it is made, so a
        // sign-up on one date never carries to another. Slots turn RSVP on.
        slots: {
          type: 'array',
          label: 'church:eventSlots',
          help: 'church:eventSlotsHelp',
          titleField: 'name',
          fields: {
            add: {
              name: {
                type: 'string',
                label: 'church:eventSlotName',
                required: true
              },
              count: {
                type: 'integer',
                label: 'church:eventSlotCount',
                min: 1,
                max: 50,
                def: 1,
                required: true
              }
            }
          }
        },
        regularService: {
          type: 'boolean',
          label: 'church:eventRegularService',
          help: 'church:eventRegularServiceHelp',
          def: false
        },
        publicEvent: {
          type: 'boolean',
          label: 'church:eventPublic',
          help: 'church:eventPublicHelp',
          def: true
        },
        status: {
          type: 'select',
          label: 'church:eventStatus',
          def: 'scheduled',
          choices: [
            {
              label: 'church:eventStatusScheduled',
              value: 'scheduled'
            },
            {
              label: 'church:eventStatusChanged',
              value: 'changed'
            },
            {
              label: 'church:eventStatusPostponed',
              value: 'postponed'
            },
            {
              label: 'church:eventStatusCancelled',
              value: 'cancelled'
            }
          ]
        },
        announceFrom: {
          type: 'date',
          label: 'church:eventAnnounceFrom',
          help: 'church:eventAnnounceFromHelp'
        },
        notifyFacebook: {
          type: 'boolean',
          label: 'church:eventNotifyFacebook',
          help: 'church:eventNotifyFacebookHelp',
          def: true
        },
        _image: {
          type: 'relationship',
          label: 'church:eventImage',
          withType: '@apostrophecms/image',
          max: 1
        },
        _contact: {
          type: 'relationship',
          label: 'church:eventContact',
          withType: 'person',
          max: 1
        },
        // Set from the contact on every save: people are office-only records,
        // and the event page shows members only the name.
        contactName: {
          type: 'string',
          label: 'church:eventContact',
          readOnly: true,
          hidden: true
        },
        repeatPattern: {
          type: 'select',
          label: 'church:eventRepeatPattern',
          choices: [
            {
              label: 'church:eventRepeatWeekly',
              value: 'weekly'
            },
            {
              label: 'church:eventRepeatNthWeekday',
              value: 'nth-weekday'
            }
          ],
          def: 'weekly',
          if: { dateType: 'repeat' }
        },
        repeatEnds: {
          type: 'select',
          label: 'church:eventRepeatEnds',
          choices: [
            {
              label: 'church:eventRepeatEndsCount',
              value: 'count'
            },
            {
              label: 'church:eventRepeatEndsUntil',
              value: 'until'
            },
            {
              label: 'church:eventRepeatEndsNever',
              value: 'never'
            }
          ],
          def: 'count',
          if: { dateType: 'repeat' }
        },
        repeatUntil: {
          type: 'date',
          label: 'church:eventRepeatUntil',
          if: {
            dateType: 'repeat',
            repeatEnds: 'until'
          }
        },
        // The series link, and the rule, as stored fields so they survive
        // publishing (Apostrophe copies only schema fields). Only this module
        // sets them: readOnly keeps a save from clearing or changing them.
        eventGroupId: {
          type: 'string',
          label: 'Series',
          hidden: true,
          readOnly: true
        },
        isClone: {
          type: 'boolean',
          label: 'Repeat copy',
          hidden: true,
          readOnly: true
        },
        // Set by a "this one only" edit. The nightly top-up never copies an
        // exception, so a one-off change (a guest speaker, a cancellation)
        // can't spread to the dates it creates.
        seriesException: {
          type: 'boolean',
          label: 'Edited on its own',
          hidden: true,
          readOnly: true
        },
        // The starts this event had before it was moved, oldest first (LGC-102).
        // Set only when a move is published (see recordMove); an editor never
        // types it. Each entry is a UTC instant, and `allDay` says whether
        // that start was a whole day.
        previousStartDates: {
          type: 'array',
          label: 'Earlier starts',
          hidden: true,
          readOnly: true,
          fields: {
            add: {
              at: {
                type: 'string',
                label: 'Start'
              },
              allDay: {
                type: 'boolean',
                label: 'All day'
              }
            }
          }
        },
        ruleDate: {
          type: 'string',
          label: 'Rule date',
          hidden: true,
          readOnly: true
        },
        seriesRule: {
          type: 'string',
          label: 'Series rule',
          hidden: true,
          readOnly: true
        }
      },
      remove: [ 'repeatInterval' ],
      group: {
        basics: {
          fields: [
            'description', 'moreInfoUrl', 'startDate', 'allDay', 'startTime', 'endTime', 'place',
            'forGroup', 'rsvp', 'slots', 'status', 'publicEvent', 'regularService'
          ]
        },
        announce: {
          label: 'church:eventGroupAnnounce',
          fields: [ 'announceFrom', 'notifyFacebook', '_image', '_contact' ]
        },
        advanced: {
          label: 'aposEvent:advanced',
          fields: [
            'dateType', 'endDate', 'repeatPattern', 'repeatEnds', 'repeatCount', 'repeatUntil'
          ]
        }
      }
    };
  },
  handlers(self) {
    return {
      beforeSave: {
        // The "More information" link, however the event is saved (LGC-135).
        checkMoreInfo(req, piece) {
          try {
            piece.moreInfoUrl = normalizeMoreInfoUrl(piece.moreInfoUrl);
          } catch (error) {
            throw self.apos.error('invalid', error.message, {
              field: 'moreInfoUrl',
              path: 'moreInfoUrl'
            });
          }
        },
        // Slots are answered on the RSVP page, so an event with slots asks
        // for RSVPs, however it is saved (LGC-174, decision 3).
        slotsNeedRsvp(req, piece) {
          if (Array.isArray(piece.slots) && piece.slots.length) {
            piece.rsvp = true;
          }
        },
        syncVisibility(req, piece) {
          // The public flag is the one switch: a members-only event is
          // login-required, so anonymous visitors get a 404 for its page.
          piece.visibility = piece.publicEvent === false ? 'loginRequired' : 'public';
          if (!piece.ruleDate) {
            piece.ruleDate = piece.startDate;
          }
        },
        // An event can't end before it starts, however it is saved: the admin
        // editor, REST, MCP or code (LGC-192). The office screen has its own
        // form check, from the same rule. An event already stored with a bad
        // end can still be saved while its dates and times stay as they are,
        // so an unrelated edit doesn't get stuck.
        async refuseEndBeforeStart(req, piece) {
          const problem = endProblem(piece);
          if (!problem) {
            return;
          }
          const stored = piece._id && await self.apos.doc.db.findOne({ _id: piece._id });
          const same = stored && [ 'startDate', 'endDate', 'dateType', 'allDay', 'startTime', 'endTime' ]
            .every(key => (stored[key] ?? '') === (piece[key] ?? ''));
          if (!same) {
            throw self.apos.error('invalid', problem.message, {
              field: problem.field,
              path: problem.field
            });
          }
        },
        // A direct save of a series occurrence is a one-off unless the editor
        // said "this and all after" (the admin prompt sends _seriesScope).
        // Saves from editSeries, the top-up, publishing and localizing don't
        // come through here as edits: the stored draft is compared, so only a
        // changed field counts. Keeps the guard true for REST and MCP saves too.
        async markSeriesException(req, piece) {
          if (piece.aposMode !== 'draft' || !piece.eventGroupId || !piece._id || req.seriesEditing) {
            return;
          }
          if (self.seriesScopeOf(req) === 'following') {
            return;
          }
          const stored = await self.apos.doc.db.findOne({ _id: piece._id });
          if (!stored || stored.seriesException) {
            return;
          }
          const changed = [ ...SERIES_FIELDS, ...ONE_ONLY_FIELDS ].some(key => {
            if (key === 'slots') {
              return slotKey(stored.slots) !== slotKey(piece.slots);
            }
            const before = stored[key] === undefined || stored[key] === null ? '' : stored[key];
            const after = piece[key] === undefined || piece[key] === null ? '' : piece[key];
            return before !== after;
          });
          if (changed) {
            piece.seriesException = true;
            // Same as editSeries: moving an occurrence marks it "changed".
            if (piece.status === 'scheduled' && stored.status === 'scheduled' &&
              MOVING_FIELDS.some(key => (stored[key] || '') !== (piece[key] || ''))) {
              piece.status = 'changed';
            }
          }
        },
        async setContactName(req, piece) {
          const id = (piece._contact && piece._contact[0] && piece._contact[0].aposDocId) ||
            (piece.contactIds && piece.contactIds[0]);
          if (!id) {
            piece.contactName = '';
            return;
          }
          const person = await self.apos.doc.db.findOne({
            type: 'person',
            aposDocId: String(id).split(':')[0]
          });
          piece.contactName = person
            ? `${person.preferredName || person.firstName} ${person.lastName}`
            : '';
        }
      },
      beforeInsert: {
        // Replaces the stock handler: also records the rule on the parent.
        setGroupId(req, piece) {
          // Runs before beforeSave, and ruleFor would throw a bare RangeError.
          self.checkDates(piece);
          if (piece.dateType === 'repeat' && !piece.eventGroupId && piece.aposMode === 'draft') {
            piece.eventGroupId = self.apos.util.generateId();
            piece.seriesRule = JSON.stringify(ruleFor(piece));
            piece.ruleDate = piece.startDate;
          }
        }
      },
      afterInsert: {
        // Replaces the stock handler; calls our repeatEvent.
        async createRepeatItems(req, piece) {
          if (piece.isClone) {
            return;
          }
          if (piece.dateType === 'repeat' && piece.aposMode === 'draft') {
            await self.repeatEvent(req, piece);
          }
        }
      },
      afterSave: {
        // "This and all after" from the admin editor: the form has saved this
        // occurrence, so carry the same changes to the ones after it.
        async applyToFollowing(req, piece) {
          if (req.seriesEditing || piece.aposMode !== 'draft' || !piece.eventGroupId ||
            self.seriesScopeOf(req) !== 'following') {
            return;
          }
          const changes = {};
          for (const key of SERIES_FIELDS) {
            changes[key] = piece[key];
          }
          // The status is the one thing the form didn't necessarily mean to
          // spread: a cancelled occurrence doesn't cancel the series.
          delete changes.status;
          await self.editSeries(req, piece._id, 'following', changes);
        }
      },
      beforePublish: {
        // A move counts when it is published, not when it is typed: an editor
        // can change a draft three times and the public sees one move. The
        // published copy is read from the database, because it has already
        // been overwritten with the draft by now (and its start isn't worked
        // out until it is saved, so the draft's is the new one).
        async recordMove(req, data) {
          if (data.firstTime) {
            return;
          }
          const stored = await self.apos.doc.db.findOne({ _id: data.published._id });
          data.published.previousStartDates = self.recordMove(stored, data.draft);
          // LGC-174 (decision 8b): a new date, time or place, or a
          // cancellation, goes to everyone who answered the RSVP once it is
          // public. Noted here, where the old copy can still be read; sent
          // after the publish.
          const kind = changeKind(stored, data.draft);
          if (kind) {
            req.rsvpChanges = req.rsvpChanges || new Map();
            req.rsvpChanges.set(data.published._id, kind);
          }
        }
      },
      afterPublish: {
        // The email noted in beforePublish. A mail failure is logged, never
        // undoes the publish.
        async tellAnswerers(req, data) {
          const kind = req.rsvpChanges && req.rsvpChanges.get(data.published._id);
          if (!kind || !self.apos.eventOffice) {
            return;
          }
          req.rsvpChanges.delete(data.published._id);
          try {
            await self.apos.eventOffice.tellAnswerers(req, data.published, kind);
          } catch (error) {
            self.apos.util.error(error);
          }
        },
        // Replaces the stock handler, which looked children up through a query
        // that couldn't see the group id after publishing.
        async publishChildren(req, data) {
          if (data.published.dateType !== 'repeat' || !data.firstTime) {
            return;
          }
          const children = await self.apos.doc.db.find({
            type: self.name,
            aposMode: 'draft',
            aposLocale: data.draft.aposLocale,
            eventGroupId: data.draft.eventGroupId,
            isClone: true
          }).toArray();
          for (const child of children) {
            await self.publish(req, await self.findOneForEditing(req.clone({ mode: 'draft' }), { _id: child._id }));
          }
        }
      }
    };
  },
  methods(self) {
    return {
      // The forGroup field's choices: every group, by name, plus "none".
      async groupChoices(req) {
        const groups = await self.apos.doc.db.find({
          type: 'group',
          aposMode: { $in: [ 'published', null ] },
          archived: { $ne: true }
        }).sort({ title: 1 }).toArray();
        const seen = new Set();
        const choices = [ {
          label: 'church:eventForGroupNone',
          value: ''
        } ];
        for (const group of groups) {
          if (!seen.has(group.aposDocId || group._id)) {
            seen.add(group.aposDocId || group._id);
            choices.push({
              label: group.title,
              value: group.aposDocId || group._id
            });
          }
        }
        return choices;
      },
      // The scope the admin prompt chose, sent in the body (`_seriesScope`) or
      // the query (`seriesScope`); null when the save didn't say.
      seriesScopeOf(req) {
        const raw = (req.body && req.body._seriesScope) || (req.query && req.query.seriesScope);
        return self.apos.launder.select(raw, [ 'this', 'following' ], null);
      },
      // Chicago wall-clock to UTC instants (replaces the stock method).
      // Refuses, as `invalid` naming the field, a start (or, for several
      // days, an end) that isn't a real YYYY-MM-DD date (LGC-191). Every way of
      // saving ends here, so the admin, REST and both MCPs get the same answer
      // and nothing is saved. A date is never guessed.
      checkDates(piece) {
        const fields = piece.dateType === 'consecutive' ? [ 'startDate', 'endDate' ] : [ 'startDate' ];
        for (const field of fields) {
          const problem = dateProblem(piece[field]);
          if (problem) {
            const label = field === 'startDate' ? 'The event\'s date' : 'The last day';
            throw self.apos.error('invalid', `${label} ${problem}. Give it as YYYY-MM-DD, for example 2027-01-16.`, {
              field,
              path: field
            });
          }
        }
      },
      denormalizeDatesAndTimes(piece) {
        self.checkDates(piece);
        if (piece.dateType !== 'consecutive') {
          piece.endDate = piece.startDate;
        }
        if (piece.dateType === 'repeat') {
          piece.hasClones = true;
        }
        const { start, end } = instants({
          startDate: piece.startDate,
          endDate: piece.endDate,
          allDay: piece.allDay,
          startTime: piece.startTime,
          endTime: piece.endTime
        });
        piece.start = start;
        piece.end = end;
      },
      // Creates the other occurrences of a new series (replaces the stock
      // method). The first one is the piece itself.
      async repeatEvent(req, piece) {
        const dates = firstOccurrences(piece, rules.todayIso()).slice(1);
        for (const occurrence of dates) {
          await self.insert(req, self.occurrenceFrom(piece, occurrence.date));
        }
      },
      // A new, scheduled occurrence copied from `template` on `date`.
      occurrenceFrom(template, date, overrides = {}) {
        const copy = { ...template };
        for (const key of [
          '_id', 'aposDocId', 'aposLocale', 'createdAt', 'updatedAt', 'updatedBy', 'createdBy', 'lastPublishedAt', 'modified'
        ]) {
          delete copy[key];
        }
        Object.assign(copy, {
          isClone: true,
          hasClones: false,
          dateType: 'single',
          startDate: date,
          endDate: date,
          ruleDate: date,
          status: 'scheduled',
          seriesException: false,
          announceFrom: null,
          slug: `${String(template.slug).replace(/-\d{4}-\d{2}-\d{2}$/, '')}-${date}`
        }, overrides);
        self.denormalizeDatesAndTimes(copy);
        return copy;
      },
      // One series' draft occurrences, earliest first.
      async seriesOf(req, eventGroupId) {
        const found = await self.apos.doc.db.find({
          type: self.name,
          aposMode: 'draft',
          aposLocale: `${req.locale || 'en'}:draft`,
          eventGroupId,
          archived: { $ne: true }
        }).toArray();
        return found.sort((a, b) => a.start - b.start);
      },
      // "This one only" / "this and all after" (events-poc.md, Repeats).
      // `at` is the _id of the occurrence the editor opened, `scope` is 'this'
      // or 'following', `changes` the fields to set. Returns the changed
      // records. Works on drafts; with { publish: true } it publishes each
      // changed occurrence that has been published before.
      async editSeries(req, at, scope, changes, { publish = false } = {}) {
        // Saves made here are already scoped; the direct-save guard skips them.
        const draftReq = req.clone({
          mode: 'draft',
          seriesEditing: true
        });
        const opened = await self.findOneForEditing(draftReq, { _id: at });
        if (!opened) {
          throw self.apos.error('notfound');
        }
        if (!opened.eventGroupId) {
          return [ await self.updateOccurrence(draftReq, opened, changes, scope, publish) ];
        }
        const all = await self.seriesOf(draftReq, opened.eventGroupId);
        const picked = occurrencesToChange(
          all.map(o => ({
            id: o._id,
            startsAt: o.start.toISOString()
          })),
          opened._id,
          scope
        );
        const changed = [];
        for (const { id } of picked) {
          const piece = all.find(o => o._id === id);
          changed.push(await self.updateOccurrence(draftReq, piece, changes, scope, publish));
        }
        return changed;
      },
      async updateOccurrence(req, piece, changes, scope, publish) {
        const allowed = scope === 'this' ? [ ...SERIES_FIELDS, ...ONE_ONLY_FIELDS, ...RELATIONSHIPS ] : SERIES_FIELDS;
        const set = {};
        for (const key of allowed) {
          if (key in changes) {
            set[key] = changes[key];
          }
        }
        // A one-day event moved to another date moves its end date with it.
        if ('startDate' in set && !('endDate' in set)) {
          set.endDate = set.startDate;
        }
        if (!('status' in set) && piece.status === 'scheduled' &&
          MOVING_FIELDS.some(key => key in set && set[key] !== piece[key])) {
          set.status = 'changed';
        }
        Object.assign(piece, set);
        if (scope === 'this' && piece.eventGroupId) {
          piece.seriesException = true;
        }
        // A time change for this and all after is the series' new time.
        if (scope === 'following' && piece.seriesRule && ('startTime' in set || 'endTime' in set)) {
          const rule = JSON.parse(piece.seriesRule);
          rule.time = clock(piece.startTime);
          rule.durationMinutes = instants({
            ...piece,
            endDate: piece.startDate
          }).durationMinutes;
          piece.seriesRule = JSON.stringify(rule);
        }
        const saved = await self.update(req, piece);
        if (publish && await self.hasPublished(saved)) {
          await self.publish(req, saved);
        }
        return saved;
      },
      // The earlier starts to keep after `stored` (the published copy as it
      // was) becomes `next`: the old list, plus the old start when the date or
      // time moved. A regular service is never recorded: a new time for the
      // Sunday class is the church's hours changing, not an event moving.
      recordMove(stored, next) {
        const before = (stored && stored.previousStartDates) || [];
        if (!stored || !stored.start || !next.start || next.regularService || stored.regularService) {
          return before;
        }
        const moved = stored.allDay && next.allDay
          ? stored.startDate !== next.startDate
          : Boolean(stored.allDay) !== Boolean(next.allDay) ||
            new Date(stored.start).getTime() !== new Date(next.start).getTime();
        if (!moved) {
          return before;
        }
        return [
          ...before,
          {
            _id: self.apos.util.generateId(),
            metaType: 'arrayItem',
            scopedArrayName: 'previousStartDates',
            at: new Date(stored.start).toISOString(),
            allDay: Boolean(stored.allDay)
          }
        ];
      },
      // "Tue, Dec 15" (and the time, when the event is still on that day), for
      // the newest earlier start; '' when the event hasn't moved or is a
      // cancelled one. Chicago time, like whenText.
      // The event's "More information" link for a page, or null (LGC-135).
      // `external` is true unless it's on the site's own origin or the
      // church's current site from config, so the template opens it in a new
      // tab and says so. A stored value that fails the check shows nothing.
      moreInfoLink(piece, origin) {
        let href;
        try {
          href = normalizeMoreInfoUrl(piece && piece.moreInfoUrl);
        } catch {
          return null;
        }
        if (!href) {
          return null;
        }
        const site = self.apos.modules['church-site'];
        const current = site && site.options.site && site.options.site.currentSiteUrl;
        return {
          href,
          external: !isOwnSite(href, [ origin, self.apos.baseUrl, current ])
        };
      },
      // A regular service on its usual footing (LGC-121): about 150 a year,
      // each with its own page, so search engines are told to skip them and
      // visitors are sent to the service times instead. A cancelled, postponed or changed
      // one is news, so it keeps its page, as its JSON-LD does (lib/jsonld.js).
      isRoutineService(piece) {
        return Boolean(piece && piece.regularService) &&
          ![ 'cancelled', 'changed', 'postponed' ].includes(piece.status);
      },
      movedFromText(piece, locale = 'en') {
        const list = piece.previousStartDates || [];
        const last = list[list.length - 1];
        if (!last || !last.at || [ 'cancelled', 'postponed' ].includes(piece.status)) {
          return '';
        }
        const zone = { timeZone: timeZone() };
        const day = new Intl.DateTimeFormat(locale, {
          ...zone,
          weekday: 'short',
          month: 'short',
          day: 'numeric'
        });
        const time = new Intl.DateTimeFormat(locale, {
          ...zone,
          timeStyle: 'short'
        });
        const old = new Date(last.at);
        const sameDay = day.format(old) === day.format(new Date(piece.start));
        return last.allDay || !sameDay ? day.format(old) : `${day.format(old)}, ${time.format(old)}`;
      },
      async hasPublished(draft) {
        return Boolean(await self.apos.doc.db.findOne({
          aposDocId: draft.aposDocId,
          aposLocale: draft.aposLocale.replace(':draft', ':published')
        }, { projection: { _id: 1 } }));
      },
      // The nightly job: fill every open-ended series 12 months ahead. Safe to
      // run twice; it only creates dates the series doesn't have yet (moved
      // and cancelled occurrences count as having theirs). A new occurrence is
      // published when its series already is, so the public site and the feeds
      // see it. Returns how many were created.
      async topUpSeries(req, { today = rules.todayIso(), months = 12 } = {}) {
        const draftReq = req.clone({ mode: 'draft' });
        const groups = await self.apos.doc.db.distinct('eventGroupId', {
          type: self.name,
          aposMode: 'draft',
          repeatEnds: 'never',
          eventGroupId: { $nin: [ null, '' ] },
          archived: { $ne: true }
        });
        let created = 0;
        for (const group of groups) {
          // Per locale: events are localized, so each locale has its own series.
          const locales = await self.apos.doc.db.distinct('aposLocale', {
            type: self.name,
            aposMode: 'draft',
            eventGroupId: group
          });
          for (const aposLocale of locales) {
            created += await self.topUpOne(draftReq.clone({ locale: aposLocale.split(':')[0] }), group, today, months);
          }
        }
        return created;
      },
      async topUpOne(req, group, today, months) {
        const all = await self.apos.doc.db.find({
          type: self.name,
          aposMode: 'draft',
          aposLocale: `${req.locale}:draft`,
          eventGroupId: group
        }).toArray();
        // Archived occurrences still count as existing: the top-up must not
        // bring back one the office removed.
        // The template is the newest occurrence that still follows the series:
        // not archived, not edited on its own. "This and all after" edits reach
        // it, so it carries the series' current details.
        const template = all
          .filter(o => !o.archived && !o.seriesException)
          .sort((a, b) => (a.ruleDate < b.ruleDate ? 1 : -1))[0];
        if (!template || !template.seriesRule) {
          return 0;
        }
        const rule = JSON.parse(template.seriesRule);
        const wanted = topUp(rule, all.map(o => o.ruleDate), today, months);
        const published = await self.hasPublished(template);
        for (const occurrence of wanted) {
          const startTime = clock(rule.time);
          const [ h, m ] = startTime.split(':').map(Number);
          const endMinutes = h * 60 + m + (rule.durationMinutes || 0);
          const endTime = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
          const created = await self.insert(req, self.occurrenceFrom(template, occurrence.date, {
            startTime,
            endTime,
            seriesRule: template.seriesRule
          }));
          if (published) {
            await self.publish(req, created);
          }
        }
        return wanted.length;
      },
      // "Sunday, December 6, 2026, 10:00 AM to 11:00 AM", in the church's time.
      whenText(piece, locale = 'en') {
        const zone = { timeZone: timeZone() };
        const day = new Intl.DateTimeFormat(locale, {
          ...zone,
          dateStyle: 'full'
        });
        const time = new Intl.DateTimeFormat(locale, {
          ...zone,
          timeStyle: 'short'
        });
        if (piece.allDay) {
          return day.format(piece.start);
        }
        return `${day.format(piece.start)}, ${time.format(piece.start)} – ${time.format(piece.end)}`;
      },
      // The plain shape the feeds and the Google Calendar link take.
      // The published events near a bulletin date, in the shape the bulletin
      // logic wants (events-poc.md "Where an event goes"). Returns null when
      // the church has no events at all, so the bulletin can fall back to its
      // demo source; an empty list means events exist but none are near.
      // announceFrom defaults to 14 days before the start, as announce.js does.
      async bulletinData(req, date) {
        const published = self.apos.task.getReq({
          role: 'admin',
          mode: 'published'
        });
        if (!await self.apos.doc.db.findOne({
          type: self.name,
          aposMode: 'published'
        })) {
          return null;
        }
        const from = new Date(localToInstant(addDays(date, -1), '00:00'));
        const to = new Date(localToInstant(addDays(date, 16), '00:00'));
        const pieces = await self.find(published, {
          start: {
            $gte: from,
            $lt: to
          }
        }).sort({ start: 1 }).limit(500).toArray();
        return pieces.map(piece => ({
          id: piece.aposDocId,
          title: piece.title,
          startsAt: piece.start.toISOString(),
          allDay: Boolean(piece.allDay),
          startDate: piece.startDate || instantToLocal(piece.start).date,
          endDate: piece.endDate || piece.startDate || instantToLocal(piece.start).date,
          announceFrom: piece.announceFrom
            ? new Date(localToInstant(piece.announceFrom, '00:00')).toISOString()
            : new Date(piece.start.getTime() - 14 * 86400000).toISOString(),
          isRegularService: Boolean(piece.regularService),
          status: piece.status || 'scheduled',
          location: piece.place || '',
          visibility: piece.publicEvent === false ? 'members' : 'public'
        }));
      },
      feedShape(piece, absoluteUrl) {
        const local = instantToLocal(piece.start);
        return {
          id: piece.aposDocId,
          title: piece.title,
          description: piece.description,
          moreInfoUrl: piece.moreInfoUrl || '',
          place: piece.place,
          startsAt: piece.start.toISOString(),
          endsAt: piece.end.toISOString(),
          allDay: Boolean(piece.allDay),
          startDate: piece.startDate || local.date,
          endDate: piece.endDate || piece.startDate || local.date,
          status: piece.status || 'scheduled',
          url: piece._url ? absoluteUrl(piece._url) : null,
          updatedAt: piece.updatedAt || null
        };
      }
    };
  },
  apiRoutes(self) {
    return {
      post: {
        ':_id/edit-series': async (req) => {
          const body = req.body || {};
          if (!self.apos.permission.can(req, 'edit', self.name)) {
            throw self.apos.error('forbidden');
          }
          const scope = self.apos.launder.select(body.scope, [ 'this', 'following' ], 'this');
          const changes = body.changes && typeof body.changes === 'object' ? body.changes : {};
          const changed = await self.editSeries(req, self.inferIdLocaleAndMode(req, req.params._id), scope, changes, {
            publish: self.apos.launder.boolean(body.publish)
          });
          return { changed: changed.map(o => o._id) };
        }
      }
    };
  },
  tasks(self) {
    return {
      'top-up': {
        usage: 'Fills every open-ended event series 12 months ahead. Run nightly; safe to run twice.',
        async task() {
          const created = await self.topUpSeries(self.apos.task.getReq());
          // eslint-disable-next-line no-console
          console.log(`Created ${created} event occurrence${created === 1 ? '' : 's'}.`);
        }
      }
    };
  },
  helpers(self) {
    return {
      googleCalendarUrl(piece) {
        const base = self.apos.baseUrl;
        return googleCalendarUrl(self.feedShape(piece, url => (base ? new URL(url, base).toString() : null)));
      },
      whenText(piece, locale) {
        return self.whenText(piece, locale);
      },
      movedFromText(piece, locale) {
        return self.movedFromText(piece, locale);
      },
      moreInfoLink(piece, origin) {
        return self.moreInfoLink(piece, origin);
      },
      isRoutineService(piece) {
        return self.isRoutineService(piece);
      }
    };
  }
};
