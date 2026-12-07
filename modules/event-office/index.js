// The office's calendar editor (LGC-118): a month and week calendar at
// /calendar/edit where the office adds, edits, cancels and deletes events the
// way Google Calendar works, instead of through Apostrophe's events manager.
// Edits to a repeating event ask "this event / this and following / all
// events". Everything goes through the event module (editSeries, insert,
// publish), so the feeds, the bulletin, the top-up and the MCP connector see
// the same records. The Apostrophe admin still works as a fallback.
const fs = require('node:fs');
const path = require('node:path');
const { instantToLocal } = require('@church-system/calendar-logic');
const office = require('../../lib/event-office.js');

const PAGE = '/calendar/edit';
const RANGE_LIMIT = 2000;
const CLIENT = fs.readFileSync(path.join(__dirname, 'lib', 'client.js'), 'utf8');

// Words the page's script shows, from the church i18n namespace.
const STRINGS = [
  'evoToday', 'evoMonth', 'evoWeek', 'evoPrev', 'evoNext', 'evoNew', 'evoMore',
  'evoTitle', 'evoDate', 'evoEndDate', 'evoAllDay', 'evoStart', 'evoEnd', 'evoPlace',
  'evoDescription', 'evoPublic', 'evoMembers', 'evoRegular', 'evoRegularHelp',
  'evoAnnounceFrom', 'evoAnnounceHelp', 'evoRepeat', 'evoRepeatNone', 'evoRepeatWeekly',
  'evoRepeatMonthly', 'evoEnds', 'evoEndsNever', 'evoEndsOn', 'evoEndsAfter', 'evoTimes',
  'evoMoreOptions', 'evoFewerOptions', 'evoSave', 'evoCancelForm', 'evoClose', 'evoEdit',
  'evoCancelEvent', 'evoRestore', 'evoDelete', 'evoPublish', 'evoDraft', 'evoCancelled',
  'evoChanged', 'evoRepeats', 'evoScopeTitleEdit', 'evoScopeTitleCancel',
  'evoScopeTitleDelete', 'evoScopeThis', 'evoScopeFollowing', 'evoScopeAll', 'evoOk',
  'evoDeleteConfirm', 'evoSaved', 'evoFailed', 'evoDayLabel', 'evoAddOn', 'evoMoreCount',
  'evoRepeatFixed', 'evoAdmin', 'evoLoading', 'evoNth1', 'evoNth2', 'evoNth3', 'evoNth4',
  'evoNthLast', 'evoMembersTag', 'evoWhoSees'
];

module.exports = {
  options: { alias: 'eventOffice' },
  methods(self) {
    const draftReq = req => req.clone({
      mode: 'draft',
      seriesEditing: true
    });
    return {
      adminOnly(req, res) {
        if (!self.apos.permission.isAdmin(req)) {
          res.status(req.user ? 403 : 404).send('Not found');
          return false;
        }
        return true;
      },
      today() {
        return instantToLocal(new Date()).date;
      },
      // The occurrences that touch [from, to], drafts included, in the shape
      // the page draws.
      async range(req, from, to) {
        const pieces = await self.apos.event.find(req.clone({ mode: 'draft' }), {
          startDate: { $lte: to },
          endDate: { $gte: from }
        }).sort({
          startDate: 1,
          start: 1
        }).limit(RANGE_LIMIT).toArray();
        return pieces.map(self.shape);
      },
      shape(piece) {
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
          publicEvent: piece.publicEvent !== false,
          regularService: Boolean(piece.regularService),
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
        const fields = office.readForm(body);
        const r = req.clone({ mode: 'draft' });
        const piece = await self.apos.event.insert(r, {
          ...self.apos.event.newInstance(),
          ...fields
        });
        await self.apos.event.publish(r, piece);
        return piece;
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
        const piece = await self.opened(req, id);
        const form = office.readForm(body, { withRepeat: false });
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
        const changed = await self.applyChanges(req, piece, scope, changes);
        return { changed: changed.length };
      },
      async setStatus(req, id, scope, status) {
        const piece = await self.opened(req, id);
        const scopes = piece.eventGroupId ? [ 'this', 'following', 'all' ] : [ 'this' ];
        if (!scopes.includes(scope)) {
          if (scopes.length > 1) {
            return { needsScope: scopes };
          }
          scope = 'this';
        }
        const changed = await self.applyChanges(req, piece, scope, { status });
        return { changed: changed.length };
      },
      // Delete moves to Apostrophe's archive (which unpublishes), so it can be
      // undone from the admin. "This and following" also ends the series the
      // day before, or the nightly top-up would fill it in again.
      async remove(req, id, scope) {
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
        const piece = await self.opened(req, id);
        const r = draftReq(req);
        const all = piece.eventGroupId ? await self.apos.event.seriesOf(r, piece.eventGroupId) : [ piece ];
        for (const o of all) {
          await self.apos.event.publish(r, o);
        }
        return { changed: all.length };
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
      if (!self.adminOnly(req, res)) {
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
    const scopeOf = req => self.apos.launder.select(body(req).scope, [ 'this', 'following', 'all' ], null);
    return {
      get: {
        [PAGE]: safe(async (req, res) => {
          res.set('Cache-Control', 'no-store');
          return self.sendPage(req, 'manage', {
            csrfName: self.apos.csrfCookieName,
            today: self.today(),
            strings: JSON.stringify(self.strings(req)),
            locale: req.locale || 'en'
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
        })
      }
    };
  }
};
