// The church's time zone: the site config's `timeZone`, set once at start-up
// with setTimeZone() (lib/time-zone.js does it for the app). Never a constant
// here, so another church in another zone gets its own clock (LGC-103).
let zone = null;

export function setTimeZone(name) {
  if (typeof name !== 'string' || !name) {
    throw new RangeError('Give the time zone as an IANA name, e.g. "Area/City"');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
  } catch {
    throw new RangeError(`Not a time zone: "${name}"`);
  }
  zone = name;
}

export function timeZone() {
  if (!zone) {
    throw new Error('The time zone is not set: call setTimeZone() with the site config\'s timeZone first');
  }
  return zone;
}
