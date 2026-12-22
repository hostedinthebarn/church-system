// "Serve together" sets (LGC-175, from LGC-133): two or more people the office wants
// down for the same role in the same period, usually a pair. The rotation tries to keep
// each set together; it is a preference only, and the coordinator is warned when a set
// can't be kept. A set works for any role, or only the roles named.
//
// Office only. The coordinator sees the sets on the roster screen; members never do.
module.exports = {
  extend: '@apostrophecms/piece-type',
  options: {
    alias: 'serveTogether',
    label: 'Serve-together set',
    pluralLabel: 'Serve-together sets',
    localized: false,
    viewRole: 'admin',
    editRole: 'admin',
    publishRole: 'admin',
    searchable: false
  },
  fields: {
    add: {
      _people: {
        type: 'relationship',
        label: 'People who serve together',
        help: 'Two or more. The rotation tries to put them in the same month (or the same Sunday) for a role.',
        withType: 'person',
        required: true,
        min: 2
      },
      _roles: {
        type: 'relationship',
        label: 'Only for these roles',
        help: 'Leave empty to apply to every role.',
        withType: 'serving-role'
      }
    },
    group: {
      basics: {
        label: 'Set',
        fields: [ 'title', '_people', '_roles' ]
      }
    }
  }
};
