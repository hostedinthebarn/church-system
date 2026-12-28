// The servers roster (LGC-208): what is wrong in a month, and a suggested next
// month saved as a draft. Member data, so demo data only; the office only.
//
// Both read through the roster module's own methods (`rolesAndNames`, `awayFor`,
// `history`), so who is eligible for a role, who is away and who served when are
// the site's rules, and the rotation and the checks are roster-logic's. The draft
// keeps to drafts itself: the status is fixed to draft and nothing is published,
// which also emails the congregation and stays a button on the roster screen.
const logic = require('@church-system/roster-logic');
const tools = require('../../../lib/mcp-tools.js');

const MONTH_PATTERN = '^\\d{4}-(0[1-9]|1[0-2])$';

module.exports = {
  register(self) {
    const { ai } = self.apos;
    const input = {
      type: 'object',
      properties: {
        month: {
          type: 'string',
          pattern: MONTH_PATTERN,
          description: 'The month, YYYY-MM. Next month if left out.'
        }
      },
      additionalProperties: false
    };
    ai.addTool({
      name: 'roster_gaps',
      label: 'Gaps and problems in a month\'s roster',
      description: 'Lists what is wrong in a month\'s servers roster: empty slots, people marked away, people down ' +
        'twice or in two roles on one Sunday. Looks at the saved roster for that month, or at the suggested one if ' +
        'none is saved yet. Changes nothing. The office only, and only on a site whose data is marked as demo data.',
      kind: 'query',
      tags: [ 'mcp' ],
      input,
      handler: 'church-mcp:rosterGaps'
    });
    ai.addTool({
      name: 'roster_draft_next_month',
      label: 'Draft next month\'s servers roster',
      description: 'Suggests next month\'s servers roster by the site\'s rotation (who has gone longest since ' +
        'serving, skipping people who are away) and saves it as a DRAFT roster. It is never published, and nobody ' +
        'is emailed: an administrator checks it on the roster screen and publishes it there. Refuses if that month ' +
        'already has a roster. The office only, and only on a site whose data is marked as demo data.',
      kind: 'action',
      tags: [ 'mcp' ],
      input,
      handler: 'church-mcp:rosterDraftNextMonth'
    });
  },

  methods(self) {
    const roster = () => {
      const module = self.apos.modules.roster;
      if (!module || typeof module.rolesAndNames !== 'function') {
        throw self.refuse('This site has no servers roster.');
      }
      return module;
    };

    const monthFor = month => month || tools.nextMonth();

    async function state(acting, module, month) {
      const { roles, names } = await module.rolesAndNames();
      const away = await module.awayFor(month);
      // Through the roster manager, so the site's permissions and hooks run.
      const doc = await module.find(acting, { month }).toObject();
      return {
        roles,
        names,
        away,
        doc,
        history: () => module.history(month)
      };
    }

    function describe({
      month, roles, names, assignments, away
    }) {
      return {
        layout: logic.layoutRoster({
          month,
          roles,
          assignments,
          names
        }),
        problems: logic.checkRoster({
          month,
          roles,
          assignments,
          away: away.sundays,
          names
        }).map(({
          type, role, date, message
        }) => ({
          type,
          role,
          date,
          message
        }))
      };
    }

    return {
      async rosterGaps(req, args) {
        return self.churchTool('roster_gaps', req, args, { demo: true }, async acting => {
          const module = roster();
          const month = monthFor(args.month);
          const found = await state(acting, module, month);
          const saved = Boolean(found.doc);
          const assignments = saved
            ? (found.doc.assignments || [])
            : logic.suggestRoster({
              month,
              roles: found.roles,
              away: found.away.sundays,
              history: await found.history()
            }).assignments;
          const { problems } = describe({
            month,
            roles: found.roles,
            names: found.names,
            assignments,
            away: found.away
          });
          return {
            month,
            source: saved ? `saved ${found.doc.status} roster` : 'suggested (nothing saved yet)',
            count: problems.length,
            gaps: problems
          };
        });
      },

      async rosterDraftNextMonth(req, args) {
        return self.churchTool('roster_draft_next_month', req, args, { demo: true }, async acting => {
          const module = roster();
          const month = monthFor(args.month);
          const found = await state(acting, module, month);
          if (found.doc) {
            throw self.refuse(`There is already a ${found.doc.status} roster for ${month}. ` +
              'Adjust it on the roster screen.');
          }
          const { assignments } = logic.suggestRoster({
            month,
            roles: found.roles,
            away: found.away.sundays,
            history: await found.history()
          });
          const saved = await module.insert(acting, {
            ...module.newInstance(),
            // A starting value: the roster type sets its own title on save
            title: month,
            month,
            status: 'draft',
            assignments
          });
          return {
            month,
            status: saved.status,
            aposDocId: saved.aposDocId,
            filled: assignments.filter(entry => entry.person).length,
            empty: assignments.filter(entry => !entry.person).length,
            ...describe({
              month,
              roles: found.roles,
              names: found.names,
              assignments,
              away: found.away
            })
          };
        });
      }
    };
  }
};
