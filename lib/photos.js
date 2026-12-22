// Directory photos (LGC-127): one per person and one group photo per
// household. Two halves, both free of Apostrophe so they test on their own:
// the rule for which photo shows where, and the cleaning of an upload.
//
// A photo is stored as `group:<householdId>` or `person:<personId>`. The
// household's older `photoIds` (set by the office in the CMS admin) still counts
// as its group photo until someone uploads one.
const sharp = require('sharp');
const rules = require('./rules.js');

const DEFAULTS = Object.freeze({
  // The real numbers come from the site config (`directory.photo`).
  maxUploadBytes: 10 * 1024 * 1024,
  maxEdge: 1600,
  quality: 82
});

function settings(site) {
  const photo = (site && site.directory && site.directory.photo) || {};
  const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? value : fallback);
  return {
    maxUploadBytes: positive(photo.maxUploadBytes, DEFAULTS.maxUploadBytes),
    maxEdge: positive(photo.maxEdge, DEFAULTS.maxEdge),
    quality: DEFAULTS.quality
  };
}

const groupKey = householdId => `group:${householdId}`;
const personKey = personId => `person:${personId}`;

// ---------- which photo shows ----------

// The household photo for the directory, the PDF and the card. `has` is the
// set of stored photo keys. Returns { kind: 'group' | 'legacy' | 'person', id }
// or null. The group photo wins; else the first listed adult, in the
// household's order (adults by age), who has a photo. A minor's own photo
// never stands in for the household. `people` are the household's people.
function householdPhoto({
  household, people, has, today = rules.todayIso()
}) {
  if (has.has(groupKey(household._id))) {
    return {
      kind: 'group',
      id: household._id
    };
  }
  if ((household.photoIds || []).length) {
    return {
      kind: 'legacy',
      id: household._id
    };
  }
  const adults = people
    .filter(person => !rules.isInactive(person) && person.status !== 'visitor' &&
      !rules.isMinor(person.dateOfBirth, today))
    .sort((a, b) => String(a.dateOfBirth).localeCompare(String(b.dateOfBirth)) ||
      String(a.firstName).localeCompare(String(b.firstName)));
  const first = adults.find(person => has.has(personKey(person._id)));
  return first
    ? {
      kind: 'person',
      id: first._id
    }
    : null;
}

// May `viewer` see this household's photo at all? The same rule as the
// household itself: the office and the household's own members always; other
// members only when the household has not opted out and someone is listed.
function canSeeHouseholdPhoto(viewer, household, people) {
  if (!viewer) {
    return false;
  }
  if (rules.isOffice(viewer) || viewer.householdId === household._id) {
    return true;
  }
  return !household.directoryOptOut && people.some(person => !rules.isInactive(person) && person.status !== 'visitor');
}

// A person's own photo (the person-level slot): the office and the
// household's own adults. Anyone else sees it only as the household photo.
function canSeeOwnPhoto(viewer, person, household) {
  if (!viewer || !household) {
    return false;
  }
  return rules.isOffice(viewer) || (viewer.householdId === household._id && viewer.isAdult !== false);
}

// The photo route's decision for `person:<id>`: the person's own photo to the
// household's adults and the office, or as the household's stand-in photo to
// anyone who may see the household.
function mayFetchPersonPhoto({
  viewer, person, household, people, has, today
}) {
  if (!household || !canSeeHouseholdPhoto(viewer, household, people)) {
    return false;
  }
  if (canSeeOwnPhoto(viewer, person, household)) {
    return true;
  }
  const shown = householdPhoto({
    household,
    people,
    has,
    today
  });
  return Boolean(shown && shown.kind === 'person' && shown.id === person._id);
}

// ---------- cleaning an upload ----------

class PhotoError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// What the file really is, from its first bytes (never its name or the
// type the browser claims).
function sniff(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ]))) {
    return 'png';
  }
  if (buffer.length >= 12 && buffer.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buffer.toString('latin1', 8, 12);
    if ([ 'heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1' ].includes(brand)) {
      return 'heic';
    }
  }
  return null;
}

// Checks the type and size, turns HEIC into JPEG, applies the camera's
// rotation, shrinks to `maxEdge` and re-encodes as JPEG. Re-encoding is what
// removes the location, time, device and every other metadata block (and
// anything appended after the picture). Returns { data, contentType, width,
// height }. Throws PhotoError('empty' | 'tooBig' | 'type' | 'unreadable').
async function cleanImage(buffer, options = {}) {
  const { maxUploadBytes, maxEdge, quality } = { ...DEFAULTS, ...options };
  if (!buffer || !buffer.length) {
    throw new PhotoError('empty');
  }
  if (buffer.length > maxUploadBytes) {
    throw new PhotoError('tooBig');
  }
  const kind = sniff(buffer);
  if (!kind) {
    throw new PhotoError('type');
  }
  try {
    let input = buffer;
    if (kind === 'heic') {
      // Loaded here so the rest of the app starts without the converter.
      const convert = require('heic-convert');
      input = Buffer.from(await convert({
        buffer,
        format: 'JPEG',
        quality: 0.9
      }));
    }
    const out = await sharp(input, {
      failOn: 'error',
      limitInputPixels: 100e6
    })
      .rotate()
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: 'inside',
        withoutEnlargement: true
      })
      .flatten({ background: '#ffffff' })
      .jpeg({
        quality,
        mozjpeg: true
      })
      .toBuffer({ resolveWithObject: true });
    return {
      data: out.data,
      contentType: 'image/jpeg',
      width: out.info.width,
      height: out.info.height
    };
  } catch (error) {
    throw new PhotoError('unreadable');
  }
}

// A small copy for the PDF, so the directory stays a sensible size.
async function thumbnail(buffer, edge = 240) {
  return sharp(buffer)
    .resize({
      width: edge,
      height: edge,
      fit: 'cover'
    })
    .jpeg({ quality: 70 })
    .toBuffer();
}

module.exports = {
  DEFAULTS,
  PhotoError,
  canSeeHouseholdPhoto,
  canSeeOwnPhoto,
  cleanImage,
  groupKey,
  householdPhoto,
  mayFetchPersonPhoto,
  personKey,
  settings,
  sniff,
  thumbnail
};
