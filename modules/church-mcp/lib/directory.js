// Search the members' directory (LGC-208, part 3): who is in which household, and
// what they serve in. Names, household and serving roles only: never an address,
// phone, email or date of birth, or anything a member hid. Those are not even loaded
// (each read names the fields it needs), and a query is never kept: the audit
// trail holds a hash of it. Member data, so demo data only; the office only.
//
// It follows the directory's own listing: active members and regular attenders, not
// visitors, not households that left the directory. Reads go through the church's own
// piece managers with the person's own request, so the site's permissions and hooks
// run, never the database directly.
const tools = require('../../../lib/mcp-tools.js');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

// Only what the answer is made of.
const PROJECTIONS = {
  person: {
    title: 1,
    firstName: 1,
    lastName: 1,
    preferredName: 1,
    householdIds: 1,
    status: 1,
    inactiveReason: 1
  },
  household: {
    title: 1,
    directoryOptOut: 1
  },
  'serving-role': {
    title: 1,
    order: 1,
    groupIds: 1
  },
  group: {
    title: 1,
    membersIds: 1
  }
};

module.exports = {
  register(self) {
    self.apos.ai.addTool({
      name: 'directory_search',
      label: 'Search the members\' directory',
      description: 'Finds households and people in the members\' directory by name, household or serving role, ' +
        'and says what each person serves in. Shows names only: no addresses, phone numbers or emails. ' +
        'The office only, and only on a site whose data is marked as demo data. Read only.',
      kind: 'query',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            maxLength: 100,
            description: 'Words to look for: every one must match. All households if left out.'
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: MAX_LIMIT,
            description: `How many households to list, up to ${MAX_LIMIT}. ${DEFAULT_LIMIT} if left out.`
          }
        },
        additionalProperties: false
      },
      maxResultChars: 120000,
      handler: 'church-mcp:directorySearch'
    });
  },

  methods(self) {
    const find = (acting, type, criteria) => self.apos.doc.getManager(type)
      .find(acting, criteria)
      .relationships(false)
      .project(PROJECTIONS[type])
      .toArray();

    return {
      async directorySearch(req, args) {
        return self.churchTool('directory_search', req, args, { demo: true }, async acting => {
          const [ people, households, roles, groups ] = await Promise.all([
            find(acting, 'person', {
              inactiveReason: { $in: [ null, '' ] },
              status: { $ne: 'visitor' }
            }),
            find(acting, 'household', { directoryOptOut: { $ne: true } }),
            find(acting, 'serving-role', {}),
            find(acting, 'group', {})
          ]);
          const rows = tools.searchRows(tools.directoryRows({
            people,
            households,
            roles,
            groups
          }), args.query);
          const limit = args.limit ?? DEFAULT_LIMIT;
          return {
            total: rows.length,
            truncated: rows.length > limit,
            households: rows.slice(0, limit)
          };
        });
      }
    };
  }
};
