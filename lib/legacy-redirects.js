// Old addresses from the church's previous site, sent on to their new home
// with a 301 (LGC-195; LGC-142 adds the rest of the old site's pages to the
// same list). The list is the site config's `legacyRedirects`, so nothing here
// names a church's paths:
//   legacyRedirects: [ { from: '/directory', to: '/members/directory' } ]
// `from` matches with or without a trailing slash, in any letter case, and the
// query string is kept. Both must be paths on this site: an old link is never
// sent off-site.

function cleanPath(value, what) {
  if (typeof value !== 'string' || !/^\/(?!\/)/.test(value) || /[\s\\]/.test(value)) {
    throw new Error(`legacyRedirects: ${what} must be a path on this site starting with one /, got ${JSON.stringify(value)}`);
  }
  return value;
}

function key(pathname) {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return trimmed.toLowerCase();
}

// A Map from the matching key to the target path. Throws on a bad entry, so a
// typo in the config stops the site at start-up, not at the first visitor.
function buildRedirects(list) {
  const map = new Map();
  for (const entry of list || []) {
    const from = cleanPath(entry && entry.from, 'from');
    const to = cleanPath(entry && entry.to, 'to');
    if (key(from) === key(to)) {
      throw new Error(`legacyRedirects: ${from} would redirect to itself`);
    }
    map.set(key(from), to);
  }
  return map;
}

// The address to send `url` (path plus any query) to, or null.
function redirectFor(url, map) {
  if (!map || !map.size || typeof url !== 'string') {
    return null;
  }
  const q = url.indexOf('?');
  const pathname = q === -1 ? url : url.slice(0, q);
  const target = map.get(key(pathname));
  if (!target) {
    return null;
  }
  return q === -1 ? target : target + url.slice(q);
}

module.exports = {
  buildRedirects,
  redirectFor
};
