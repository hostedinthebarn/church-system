// The church's own tools for Claude (LGC-208, ADR 0004), added to Apostrophe's
// MCP server with `apos.ai.addTool` and tagged `mcp`, so the site's own AI
// assistant never sees them. What each one does, who may call it and what
// replaced our old package's tools is in docs/mcp-tools.md.
//
// The connection is capped at contributor (modules/@apostrophecms/mcp), so a
// tool that needs the person's real authority builds its request from
// `req.user.realUser` and checks that role first: narrow, allow-listed and
// draft-only tools only. Every call is written to the audit trail, and a tool
// does nothing if the trail is not there.
const { todayIn } = require('../../lib/events-block.js');
const { timeZone } = require('../../lib/time-zone.js');
const tools = require('../../lib/mcp-tools.js');
const guards = require('./lib/guards.js');
const bulletin = require('./lib/bulletin.js');
const roster = require('./lib/roster.js');
const tasks = require('./lib/tasks.js');
const directory = require('./lib/directory.js');

// Each file adds its tools (`register`) and the methods that run them.
const GROUPS = [ bulletin, roster, tasks, directory ];

const EVENT = '@apostrophecms/event';
const MAX_PER_PAGE = 50;
const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';

module.exports = {
  options: { alias: 'churchMcp' },
  init(self) {
    self.addTools();
  },
  handlers(self) {
    return {
      '@apostrophecms/doc-type:beforeSave': {
        // Claude adds and moves single occurrences. A series, or a run of days, is
        // the office's in the site's own editor (see lib/mcp-tools.js).
        async singleOccurrenceOnly(req, doc) {
          if (doc.type !== EVENT || doc.aposMode !== 'draft' || !self.realUserOf(req)) {
            return;
          }
          const stored = doc._id
            ? await self.apos.doc.db.findOne({ _id: doc._id })
            : null;
          const reason = tools.seriesRefusal({
            stored,
            doc,
            seriesScope: self.apos.modules[EVENT].seriesScopeOf(req)
          });
          if (reason) {
            throw self.apos.error('invalid', reason);
          }
        }
      }
    };
  },
  methods(self) {
    return {
      ...guards(self),
      ...Object.assign({}, ...GROUPS.map(group => group.methods(self))),
      addTools() {
        for (const group of GROUPS) {
          group.register(self);
        }
        const { ai } = self.apos;
        ai.addTool({
          name: 'whoami',
          label: 'Who is connected',
          description: 'Says who this connection acts as: the person who signed in, their role on the site, and ' +
            'the role Claude works with (a contributor, so it can only draft). Read only.',
          kind: 'query',
          tags: [ 'mcp' ],
          input: {
            type: 'object',
            properties: {},
            additionalProperties: false
          },
          handler: 'church-mcp:whoami'
        });
        ai.addTool({
          name: 'events_list',
          label: 'List events',
          description: 'Lists events in date order, from today (or from `from`) to `to`, up to `limit` at a time; ' +
            'use `page` for more. Each entry is one occurrence and says whether it is part of a repeating series. ' +
            'Dates are the church\'s own, written YYYY-MM-DD. Read only.',
          kind: 'query',
          tags: [ 'mcp' ],
          input: {
            type: 'object',
            properties: {
              from: {
                type: 'string',
                pattern: DATE_PATTERN,
                description: 'The first date to list, YYYY-MM-DD. Today if left out.'
              },
              to: {
                type: 'string',
                pattern: DATE_PATTERN,
                description: 'The last date to list, YYYY-MM-DD. No end if left out.'
              },
              limit: {
                type: 'integer',
                minimum: 1,
                maximum: MAX_PER_PAGE,
                description: `How many to list, up to ${MAX_PER_PAGE}. 20 if left out.`
              },
              page: {
                type: 'integer',
                minimum: 1,
                maximum: 1000,
                description: 'Which page of that many, from 1.'
              }
            },
            additionalProperties: false
          },
          maxResultChars: 120000,
          handler: 'church-mcp:eventsList'
        });
      },

      // The clock, so a test can say what time it is.
      now() {
        return new Date();
      },

      // The person who signed in. The cap lowers `req.user` to a contributor and
      // keeps the real one on `realUser` (modules/@apostrophecms/mcp).
      realUserOf(req) {
        return (req.user && req.user.realUser) || null;
      },

      // A refusal the person sees, and Claude can say aloud.
      refuse(message) {
        return self.apos.error('aiToolError', message);
      },

      // Runs a tool and writes one audit entry for the call, whatever happens.
      // With no audit trail the tool does nothing.
      async audited(tool, req, args, run) {
        const audit = self.apos.churchAudit;
        if (!audit) {
          throw self.refuse('The audit trail is not available, so this tool is switched off.');
        }

        const { _context, ...asked } = args || {};
        const hash = tools.argsHash(asked);
        try {
          const result = await run();
          await audit.recordToolCall(req, {
            tool,
            outcome: 'ok',
            argsHash: hash
          });
          return result;
        } catch (error) {
          await audit.recordToolCall(req, {
            tool,
            outcome: error && error.name === 'aiToolError' ? 'refused' : 'error',
            reason: tools.clip(error && error.message, 200),
            argsHash: hash
          });
          throw error;
        }
      },

      async whoami(req, args) {
        return self.audited('whoami', req, args, async () => {
          const person = self.realUserOf(req) || req.user;
          return {
            _id: person._id,
            username: person.username,
            title: person.title,
            role: person.role,
            actingRole: req.user.role,
            personId: person.personId || null,
            mode: 'draft',
            locale: req.locale,
            draftsOnly: true
          };
        });
      },

      async eventsList(req, args) {
        return self.audited('events_list', req, args, async () => {
          for (const name of [ 'from', 'to' ]) {
            if (args[name] !== undefined && !tools.validDate(args[name])) {
              throw self.refuse(`${name} must be a real date written YYYY-MM-DD.`);
            }
          }
          const from = args.from ?? todayIn(timeZone(), self.now());
          const limit = args.limit ?? 20;
          const page = args.page ?? 1;
          const criteria = {
            startDate: {
              $gte: from,
              ...(args.to ? { $lte: args.to } : {})
            }
          };
          const manager = self.apos.doc.getManager(EVENT);
          const draftReq = req.clone({ mode: 'draft' });
          const total = await manager.find(draftReq, criteria).toCount();
          const docs = await manager.find(draftReq, criteria)
            .sort({
              startDate: 1,
              startTime: 1
            })
            .skip((page - 1) * limit)
            .limit(limit)
            .toArray();
          return {
            from,
            to: args.to ?? null,
            page,
            limit,
            total,
            events: docs.map(doc => tools.eventSummary(doc)),
            more: page * limit < total
          };
        });
      }
    };
  }
};
