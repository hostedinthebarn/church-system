// The optional "More information" link on an event (LGC-135): a web address
// for a page with more detail, shown on the event page, the RSVP page, the
// group's email and the calendar feeds. Every way of saving an event goes
// through `normalizeMoreInfoUrl`, so an unsafe link can't be stored however it
// arrives (the office screen, the admin, REST or the MCP).
const MAX_LENGTH = 2000;

const PROBLEM = 'Give a full web address starting with https:// or http://, for example https://example.com/page.';

class MoreInfoError extends Error {
  constructor(message) {
    super(message);
    this.name = 'invalid';
    this.field = 'moreInfoUrl';
  }
}

// '' for no link, the cleaned address for a good one, or throws MoreInfoError.
// Only absolute http and https addresses are kept: no javascript:, data:,
// mailto:, scheme-relative //host, or sign-in details (user@) in the address.
function normalizeMoreInfoUrl(value) {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw new MoreInfoError(PROBLEM);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length > MAX_LENGTH) {
    throw new MoreInfoError(`That address is too long (at most ${MAX_LENGTH} characters).`);
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new MoreInfoError(PROBLEM);
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new MoreInfoError(PROBLEM);
  }
  // No sign-in details before the host (user@ or user:secret@): checked on
  // the text as typed, up to the first / ? or #, so it is stricter than the
  // parser, which also ends the host at a backslash.
  if (![ 'http:', 'https:' ].includes(url.protocol) || !url.hostname || /^https?:\/\/[^/?#]*@/i.test(trimmed)) {
    throw new MoreInfoError(PROBLEM);
  }
  return url.href;
}

// Whether `href` is on one of the church's own sites, so it opens in the same
// tab. `origins` are full addresses (the site's own origin and the church's
// current site from config); a blank or unreadable one is skipped.
function isOwnSite(href, origins) {
  let host;
  try {
    host = new URL(href).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (origins || []).some(origin => {
    try {
      return Boolean(origin) && new URL(origin).hostname.toLowerCase() === host;
    } catch {
      return false;
    }
  });
}

module.exports = {
  MAX_LENGTH,
  MoreInfoError,
  normalizeMoreInfoUrl,
  isOwnSite
};
