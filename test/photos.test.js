// Directory photos (LGC-127): which photo shows where, and the cleaning of an
// upload. No database.
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const photos = require('../lib/photos.js');
const { placeholderPng } = require('../test-db/png.js');

const TODAY = '2026-12-01';
const adult = (id, dateOfBirth, extra = {}) => ({
  _id: id,
  firstName: id,
  dateOfBirth,
  status: 'member',
  ...extra
});
const child = id => adult(id, '2015-01-01');
const hh = (extra = {}) => ({
  _id: 'h1',
  ...extra
});
const keys = (...list) => new Set(list);

const pick = (people, have, household = hh()) => photos.householdPhoto({
  household,
  people,
  has: keys(...have),
  today: TODAY
});

test('the group photo wins over any person photo', () => {
  const shown = pick([ adult('a', '1980-01-01') ], [ 'group:h1', 'person:a' ]);
  assert.deepEqual(shown, {
    kind: 'group',
    id: 'h1'
  });
});

test('no group photo: the first adult, oldest first, who has a photo', () => {
  const people = [ adult('young', '1990-01-01'), adult('old', '1975-01-01'), adult('none', '1970-01-01') ];
  assert.deepEqual(pick(people, [ 'person:young', 'person:old' ]), {
    kind: 'person',
    id: 'old'
  });
  assert.deepEqual(pick(people, [ 'person:young' ]), {
    kind: 'person',
    id: 'young'
  });
});

test('a one-person household shows that person', () => {
  assert.deepEqual(pick([ adult('solo', '1950-01-01') ], [ 'person:solo' ]), {
    kind: 'person',
    id: 'solo'
  });
});

test('a multi-person household with no group photo and no adult photo shows none', () => {
  assert.equal(pick([ adult('a', '1980-01-01'), adult('b', '1982-01-01') ], []), null);
});

test('a minor\'s own photo never stands in for the household', () => {
  assert.equal(pick([ adult('a', '1980-01-01'), child('kid') ], [ 'person:kid' ]), null);
  assert.deepEqual(pick([ adult('a', '1980-01-01'), child('kid') ], [ 'person:kid', 'person:a' ]), {
    kind: 'person',
    id: 'a'
  });
});

test('inactive people and visitors are skipped', () => {
  const people = [
    adult('gone', '1960-01-01', { inactiveReason: 'moved' }),
    adult('guest', '1961-01-01', { status: 'visitor' }),
    adult('here', '1980-01-01')
  ];
  assert.deepEqual(pick(people, [ 'person:gone', 'person:guest', 'person:here' ]), {
    kind: 'person',
    id: 'here'
  });
});

test('a photo the office set in the CMS counts as the group photo until one is uploaded', () => {
  const household = hh({ photoIds: [ 'img1' ] });
  assert.equal(pick([ adult('a', '1980-01-01') ], [ 'person:a' ], household).kind, 'legacy');
  assert.equal(pick([ adult('a', '1980-01-01') ], [ 'group:h1' ], household).kind, 'group');
});

test('an opted-out household\'s photo is hidden from other members, not from its own or the office', () => {
  const household = hh({ directoryOptOut: true });
  const people = [ adult('a', '1980-01-01') ];
  const other = {
    role: 'guest',
    householdId: 'h2',
    isAdult: true
  };
  const own = {
    role: 'guest',
    householdId: 'h1',
    isAdult: true
  };
  const office = {
    role: 'admin',
    householdId: null,
    isAdult: true
  };
  assert.equal(photos.canSeeHouseholdPhoto(other, household, people), false);
  assert.equal(photos.canSeeHouseholdPhoto(own, household, people), true);
  assert.equal(photos.canSeeHouseholdPhoto(office, household, people), true);
  assert.equal(photos.canSeeHouseholdPhoto(other, hh(), people), true);
  assert.equal(photos.canSeeHouseholdPhoto(null, hh(), people), false);
});

test('a person\'s own photo: own adults and the office; others only while it is the household photo', () => {
  const household = hh();
  const first = adult('first', '1970-01-01');
  const second = adult('second', '1975-01-01');
  const kid = child('kid');
  const people = [ first, second, kid ];
  const has = keys('person:first', 'person:second', 'person:kid');
  const other = {
    role: 'guest',
    householdId: 'h2',
    isAdult: true
  };
  const own = {
    role: 'guest',
    householdId: 'h1',
    isAdult: true
  };
  const office = {
    role: 'admin',
    householdId: null,
    isAdult: true
  };
  const may = (viewer, person, set = has) => photos.mayFetchPersonPhoto({
    viewer,
    person,
    household,
    people,
    has: set,
    today: TODAY
  });
  assert.equal(may(own, second), true);
  assert.equal(may(own, kid), true);
  assert.equal(may(office, kid), true);
  // Another member: the first adult stands in for the household, no one else.
  assert.equal(may(other, first), true);
  assert.equal(may(other, second), false);
  assert.equal(may(other, kid), false);
  // Once there is a group photo, nobody's own photo shows to other members.
  assert.equal(may(other, first, keys('group:h1', 'person:first')), false);
});

test('an opted-out household\'s person photos are refused to other members', () => {
  const household = hh({ directoryOptOut: true });
  const person = adult('a', '1980-01-01');
  const other = {
    role: 'guest',
    householdId: 'h2',
    isAdult: true
  };
  assert.equal(photos.mayFetchPersonPhoto({
    viewer: other,
    person,
    household,
    people: [ person ],
    has: keys('person:a'),
    today: TODAY
  }), false);
});

// ---------- cleaning ----------

async function jpegWithLocation({ width = 400, height = 300, orientation = 1 } = {}) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#336699'
    }
  }).jpeg().withExif({
    IFD0: { Make: 'TestCam' },
    IFD3: {
      GPSLatitudeRef: 'N',
      GPSLatitude: '30/1 5/1 0/1',
      GPSLongitudeRef: 'W',
      GPSLongitude: '96/1 52/1 0/1'
    }
  }).withMetadata({ orientation }).toBuffer();
}

test('the test picture really carries a location before it is cleaned', async () => {
  const source = await jpegWithLocation();
  const meta = await sharp(source).metadata();
  assert.ok(meta.exif, 'the fixture has EXIF');
  assert.match(source.toString('latin1'), /TestCam/);
});

test('cleaning removes the location, the device and everything else in the metadata', async () => {
  const source = await jpegWithLocation();
  const clean = await photos.cleanImage(source);
  assert.equal(clean.contentType, 'image/jpeg');
  const meta = await sharp(clean.data).metadata();
  assert.equal(meta.exif, undefined);
  assert.equal(meta.icc, undefined);
  assert.equal(meta.xmp, undefined);
  assert.doesNotMatch(clean.data.toString('latin1'), /TestCam|GPS|Exif/);
});

test('data after the end of the picture is dropped', async () => {
  const source = Buffer.concat([ await jpegWithLocation(), Buffer.from('SECRET-TRAILER-NOTE') ]);
  const clean = await photos.cleanImage(source);
  assert.doesNotMatch(clean.data.toString('latin1'), /SECRET-TRAILER-NOTE/);
});

test('the camera\'s rotation is applied, then the flag is gone', async () => {
  const clean = await photos.cleanImage(await jpegWithLocation({
    width: 400,
    height: 300,
    orientation: 6
  }));
  assert.equal(clean.width, 300);
  assert.equal(clean.height, 400);
  assert.equal((await sharp(clean.data).metadata()).orientation, undefined);
});

test('a big picture is shrunk to the configured longest edge, a small one is left alone', async () => {
  const big = await photos.cleanImage(await jpegWithLocation({
    width: 3000,
    height: 2000
  }), { maxEdge: 1600 });
  assert.equal(big.width, 1600);
  assert.equal(big.height, Math.round(2000 * 1600 / 3000));
  const small = await photos.cleanImage(await jpegWithLocation({
    width: 400,
    height: 300
  }), { maxEdge: 1600 });
  assert.equal(small.width, 400);
});

test('a PNG is accepted and comes out as a JPEG', async () => {
  const clean = await photos.cleanImage(placeholderPng(64, 48));
  assert.equal((await sharp(clean.data).metadata()).format, 'jpeg');
});

test('the type is judged by the file\'s content, never its name', async () => {
  for (const content of [
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
    Buffer.from('GIF89a......'),
    Buffer.from('%PDF-1.7 plain text'),
    Buffer.from('<html><body>hi</body></html>')
  ]) {
    await assert.rejects(photos.cleanImage(content), { code: 'type' });
  }
});

test('a damaged picture that starts like a JPEG is refused as unreadable', async () => {
  await assert.rejects(photos.cleanImage(Buffer.from([ 0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6 ])), { code: 'unreadable' });
});

test('empty and over-size uploads are refused', async () => {
  await assert.rejects(photos.cleanImage(Buffer.alloc(0)), { code: 'empty' });
  await assert.rejects(photos.cleanImage(undefined), { code: 'empty' });
  await assert.rejects(photos.cleanImage(await jpegWithLocation(), { maxUploadBytes: 100 }), { code: 'tooBig' });
});

test('an iPhone (HEIC) file is recognised by its header', () => {
  const heic = Buffer.concat([ Buffer.from([ 0, 0, 0, 24 ]), Buffer.from('ftypheic'), Buffer.alloc(12) ]);
  assert.equal(photos.sniff(heic), 'heic');
  const mp4 = Buffer.concat([ Buffer.from([ 0, 0, 0, 24 ]), Buffer.from('ftypisom'), Buffer.alloc(12) ]);
  assert.equal(photos.sniff(mp4), null);
});

test('a HEIC-looking file that is not a real picture is refused as unreadable (the converter loads)', async () => {
  const fake = Buffer.concat([ Buffer.from([ 0, 0, 0, 24 ]), Buffer.from('ftypheic'), Buffer.alloc(64, 7) ]);
  await assert.rejects(photos.cleanImage(fake), { code: 'unreadable' });
});

test('the size cap and the longest edge come from the site config, with generic defaults', () => {
  assert.deepEqual(photos.settings({ directory: { photo: { maxUploadBytes: 5, maxEdge: 800 } } }), {
    maxUploadBytes: 5,
    maxEdge: 800,
    quality: photos.DEFAULTS.quality
  });
  assert.equal(photos.settings({}).maxUploadBytes, photos.DEFAULTS.maxUploadBytes);
  assert.equal(photos.settings(null).maxEdge, photos.DEFAULTS.maxEdge);
});

test('the La Grange site config sets the photo limits', () => {
  const site = require('../sites/la-grange/config.js');
  const settings = photos.settings(site);
  assert.equal(settings.maxUploadBytes, 10 * 1024 * 1024);
  assert.equal(settings.maxEdge, 1600);
});
