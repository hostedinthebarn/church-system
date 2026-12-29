// LGC-206: what must hold before the MCP server may start, as plain functions
// so every rule is tested without booting the app (the module calls them).
//
// 1. Every church type that holds data sets `viewRole: 'admin'`. A connection is
//    capped at contributor, so a type without it would show its documents to
//    every connection. Default-deny: a new type fails until it is guarded, or
//    named on the public list on purpose.
// 2. In production: the cap is on, no API keys are configured, and publishing
//    through MCP is off.
//
// Apostrophe's own types (`@apostrophecms/...`) are its business: the user type
// is admin-only already, and the rest are site content.
const PUBLIC_TYPES = [ 'content-page', 'blog-page', 'blog-post' ];

const CORE_PREFIX = '@apostrophecms/';

// The names of the types in `managers` (`apos.doc.managers`) that are neither
// core, nor on the public list, nor admin-only to view.
function unguardedTypes(managers, publicTypes = PUBLIC_TYPES) {
  return Object.entries(managers)
    .filter(([ name, manager ]) => !name.startsWith(CORE_PREFIX) &&
      !publicTypes.includes(name) &&
      manager.options.viewRole !== 'admin')
    .map(([ name ]) => name)
    .sort();
}

// Every reason the MCP server must not start, as messages; none when it may.
function setupProblems({
  managers, production, contributorCap, keyCount, canPublish
}) {
  const problems = [];
  const unguarded = unguardedTypes(managers);
  if (unguarded.length) {
    problems.push(
      `these types do not set viewRole: 'admin', so every MCP connection could read them: ${unguarded.join(', ')}. ` +
      'Set it, or add a public type to PUBLIC_TYPES in lib/mcp-guard.js.'
    );
  }
  if (production) {
    if (!contributorCap) {
      problems.push('the contributor cap is off, and it may not be in production.');
    }
    if (keyCount > 0) {
      problems.push('MCP access keys are set, and there are none in production: people connect through sign-in.');
    }
    if (canPublish) {
      problems.push('publishing through MCP is on: set publishMcp: false on @apostrophecms/harness.');
    }
  }
  return problems;
}

module.exports = {
  PUBLIC_TYPES,
  unguardedTypes,
  setupProblems
};
