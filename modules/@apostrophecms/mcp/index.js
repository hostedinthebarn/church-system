// The church's changes to Apostrophe's MCP server (LGC-206, ADR 0004). The
// module is off until `app.js` turns it on.
//
// Every connection acts as a contributor, whoever signed in and however: an
// admin's connection can draft but not publish, upload images or read people,
// households and office notes. The real person stays on the user as
// `realUser`, for the church's own tools (LGC-208), which check that person's
// role themselves.
//
// A member-editor or a group leader is a guest who may change events, so they
// are let in as contributors too. What they may then do is decided where the
// save happens (church-roles), not by the cap: it lets them save events, and
// church-roles refuses everything else.
const permissions = require('../../../lib/event-permissions.js');
const { setupProblems } = require('../../../lib/mcp-guard.js');

// The roles that may already work on drafts
const EDITING_ROLES = [ 'admin', 'editor', 'contributor' ];

module.exports = {
  options: {
    // Tests turn the cap off to prove they fail without it. It can't be off in
    // production (see lib/mcp-guard.js).
    contributorCap: true
  },
  handlers(self) {
    return {
      'apostrophe:modulesRegistered': {
        checkMcpSetup() {
          const problems = setupProblems({
            managers: self.apos.doc.managers,
            production: process.env.NODE_ENV === 'production',
            contributorCap: self.options.contributorCap,
            keyCount: self.apiKeys.size,
            canPublish: self.apos.aposHarness.canDoorPublish('mcp')
          });
          if (problems.length) {
            throw new Error(`The MCP server can't start: ${problems.join(' ')}`);
          }
        }
      }
    };
  },
  extendMethods(self) {
    return {
      // The approval page asks this of the signed-in person, as it was at sign-in:
      // a member-editor is a guest, so Apostrophe would refuse them before they
      // could connect. The flag is only that sign-in's note (church-signin writes
      // it); the real decision is made again from the person when the token is
      // checked (`verifyToken` below), and again on every save (church-roles).
      canConnect(_super, req) {
        const user = req.user;
        const listed = user && user.role === 'guest' && user.eventAccess === true &&
          self.options.contributorCap && Boolean(self.apos.churchRoles);
        return listed || _super(req);
      },
      // Every identity the route accepts comes through here: an OAuth access
      // token or an API key. `canConnect` and every tool then see the capped user.
      async verifyToken(_super, token) {
        const identity = await _super(token);
        return identity && {
          ...identity,
          user: await self.capUser(identity.user)
        };
      }
    };
  },
  methods(self) {
    return {
      // The user as a contributor, with the real one on `realUser`. A guest who
      // may not edit events comes back as a guest, and `canConnect` refuses them.
      async capUser(user) {
        if (!self.options.contributorCap || !user) {
          return user;
        }
        if (!EDITING_ROLES.includes(user.role) && !await self.canEditEvents(user)) {
          // Not let in, whatever sign-in noted: clear the note, which `canConnect`
          // above would otherwise take as a yes.
          return user.eventAccess
            ? {
              ...user,
              eventAccess: false
            }
            : user;
        }
        return {
          ...user,
          role: 'contributor',
          realUser: user
        };
      },

      // A guest who is a member-editor or leads a group: decided from the
      // person on every call, not from what was cached at sign-in.
      async canEditEvents(user) {
        if (user.role !== 'guest' || !user.personId || !self.apos.churchRoles) {
          return false;
        }
        return permissions.canUseEditor(await self.apos.churchRoles.actorFor(user));
      }
    };
  }
};
