// A set of people with a type. A serving group is one per serving role, and
// being in it is the eligibility to serve in that role; only the office
// manages those. A fellowship group is a men's or ladies' group, a class and
// the like.
module.exports = {
  extend: '@apostrophecms/piece-type',
  options: {
    alias: 'group',
    label: 'Group',
    pluralLabel: 'Groups',
    localized: false,
    viewRole: 'admin',
    editRole: 'admin',
    publishRole: 'admin',
    searchable: false
  },
  fields: {
    add: {
      groupType: {
        type: 'select',
        label: 'Type',
        required: true,
        def: 'fellowship',
        choices: [
          {
            label: 'Serving (office-managed)',
            value: 'serving'
          },
          {
            label: 'Fellowship',
            value: 'fellowship'
          }
        ]
      },
      _members: {
        type: 'relationship',
        label: 'Members',
        withType: 'person',
        fields: {
          add: {
            // The Lord's Supper table (LGC-175). Only the office sets it, here, and only
            // the office and the roster coordinator see it. It is never part of a
            // member's own pages, the directory, the roster, the email or the print.
            leadsPrayer: {
              type: 'boolean',
              label: 'Leads prayer at the table',
              help: 'Serving groups only. Used by the Lord\'s Supper prayer rule.',
              def: false
            }
          }
        }
      },
      _leaders: {
        type: 'relationship',
        label: 'Leaders',
        help: 'Leaders may create, edit and cancel this group\'s events, send its notice and see its member list. Fellowship groups only.',
        withType: 'person',
        if: { groupType: 'fellowship' }
      }
    },
    group: {
      basics: {
        label: 'Group',
        fields: [ 'title', 'groupType', '_members', '_leaders' ]
      }
    }
  },
  handlers(self) {
    return {
      beforeSave: {
        // The type's editRole is 'admin' today, so this can't trigger. It
        // stays so that lowering editRole for fellowship groups later can't
        // quietly open up serving groups too.
        servingIsOfficeOnly(req, doc) {
          if (doc.groupType === 'serving' && req.user && req.user.role !== 'admin') {
            throw self.apos.error('forbidden', 'Only the office manages serving groups.');
          }
        }
      }
    };
  }
};
