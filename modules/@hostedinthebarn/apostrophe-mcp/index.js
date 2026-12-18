// The church's changes to the MCP module (LGC-173). The package can't be
// edited here, so `improve` adjusts it in place.
//
// By default only contributors and above may use /mcp, and a member signs in
// as a guest. A member-editor or a group leader is a guest who may change
// events, so they are let in here and capped at contributor like anyone else.
// What they may then do is decided where the save happens (church-roles), not
// by that cap: it lets them save events, and church-roles refuses everything
// else.
const permissions = require('../../../lib/event-permissions.js');

module.exports = {
  improve: '@hostedinthebarn/apostrophe-mcp',
  extendMethods(self) {
    return {
      // The sign-in screen's check, on the session user. `eventAccess` is
      // written by church-signin at sign-in; the real decision is made again,
      // from the person, in loadUser on every call.
      isEditor(_super, user) {
        return _super(user) || (user.role === 'guest' && user.eventAccess === true);
      },
      async loadUser(_super, id) {
        const user = await _super(id);
        if (!user || user.role !== 'guest' || !user.personId || !self.apos.churchRoles) {
          return user;
        }
        const actor = await self.apos.churchRoles.actorFor(user);
        return permissions.canUseEditor(actor)
          ? {
            ...user,
            role: 'contributor'
          }
          : user;
      }
    };
  }
};
