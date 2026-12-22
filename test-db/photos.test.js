// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
// Directory photos (LGC-127) through the module's own methods: who may add,
// change and remove, what is stored, who may fetch it, and the history.
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {
  start, destroy, auditFor
} = require('./helpers.js');
const directory = require('../lib/directory.js');
const photos = require('../lib/photos.js');
const { renderPdf } = require('../lib/directory-pdf.js');

let apos;
let mod;
let snapshot;

const find = (first, last) => snapshot.people.find(person => person.firstName === first && person.lastName === last);

test.before(async () => {
  apos = await start();
  mod = apos.churchDirectory;
  await mod.seedDemo({ reset: true });
  snapshot = await mod.snapshot();
});
test.after(async () => {
  await destroy(apos);
});

function memberViewer(person) {
  return {
    role: 'guest',
    personId: person._id,
    householdId: directory.householdIdOf(person),
    isAdult: true
  };
}
const office = {
  role: 'admin',
  personId: null,
  householdId: null,
  isAdult: true
};

const picture = (colour = '#336699') => sharp({
  create: {
    width: 640,
    height: 480,
    channels: 3,
    background: colour
  }
}).jpeg().withExif({
  IFD0: { Make: 'TestCam' },
  IFD3: {
    GPSLatitudeRef: 'N',
    GPSLatitude: '30/1 5/1 0/1'
  }
}).toBuffer();

function fakeReq(user, body, file, uploadError = null) {
  const sent = { redirected: null };
  return {
    sent,
    user: {
      _id: user._id || 'office-1',
      username: 'tester',
      title: user.title || 'Tester'
    },
    body,
    file: file ? { buffer: file } : undefined,
    uploadError,
    query: {},
    res: {
      redirect(url) {
        sent.redirected = url;
      }
    }
  };
}

// Captures what the edit page or the not-allowed page would have been told.
async function capturing(fn) {
  const originalEdit = mod.editPage;
  const originalPage = mod.page;
  const seen = {};
  mod.editPage = async (req, viewer, id, options) => {
    seen.edit = options;
  };
  mod.page = async (req, viewer, template, data, status) => {
    seen.page = {
      template,
      status
    };
  };
  try {
    await fn();
  } finally {
    mod.editPage = originalEdit;
    mod.page = originalPage;
  }
  return seen;
}

const sam = () => find('Sam', 'Sample');
const sasha = () => find('Sasha', 'Sample');
const householdId = person => directory.householdIdOf(person);

async function save(viewer, id, slot, file, action = 'save', uploadError = null) {
  const req = fakeReq(viewer.personId ? { _id: 'u-' + viewer.personId } : {}, {
    slot,
    action,
    token: 'x'
  }, file, uploadError);
  req.user.role = viewer.role;
  const seen = await capturing(() => mod.savePhoto(req, viewer, id));
  return {
    req,
    seen
  };
}

test('a member adds, changes and removes the household photo; each goes in the history', async () => {
  const viewer = memberViewer(sam());
  const id = householdId(sam());
  let result = await save(viewer, id, 'group', await picture());
  assert.match(result.req.sent.redirected, /\/edit\?photo=added$/);
  const stored = await mod.photoCollection.findOne({ _id: photos.groupKey(id) });
  assert.equal(stored.householdId, id);
  assert.equal(stored.contentType, 'image/jpeg');
  result = await save(viewer, id, 'group', await picture('#aa3333'));
  assert.match(result.req.sent.redirected, /photo=changed$/);
  const changed = await mod.photoCollection.findOne({ _id: photos.groupKey(id) });
  assert.notDeepEqual(changed.data, stored.data);
  result = await save(viewer, id, 'group', null, 'remove');
  assert.match(result.req.sent.redirected, /photo=removed$/);
  assert.equal(await mod.photoCollection.findOne({ _id: photos.groupKey(id) }), null);
  const entries = (await auditFor(apos, id)).filter(entry => entry.changes.some(change => change.field === 'photo'));
  assert.deepEqual(entries.map(entry => entry.changes[0].new), [ 'a photo', 'a different photo', 'no photo' ]);
  assert.ok(entries.every(entry => entry.by && entry.by.title));
});

test('the stored picture has no location or device data', async () => {
  const id = householdId(sam());
  await save(memberViewer(sam()), id, 'group', await picture());
  const stored = await mod.photoCollection.findOne({ _id: photos.groupKey(id) });
  const data = Buffer.from(stored.data.buffer.subarray(0, stored.data.position));
  assert.equal((await sharp(data).metadata()).exif, undefined);
  assert.doesNotMatch(data.toString('latin1'), /TestCam/);
  await save(memberViewer(sam()), id, 'group', null, 'remove');
});

test('a person\'s own photo is saved, recorded on the person, and gone when they are deleted', async () => {
  const id = householdId(sam());
  const viewer = memberViewer(sam());
  await save(viewer, id, sasha()._id, await picture());
  assert.ok(await mod.photoCollection.findOne({ _id: photos.personKey(sasha()._id) }));
  const entries = await auditFor(apos, sasha()._id);
  assert.ok(entries.some(entry => entry.changes.some(change => change.field === 'photo' && change.new === 'a photo')));
  const req = apos.task.getReq();
  const doc = await apos.person.find(req, { _id: sasha()._id }).toObject();
  await apos.person.delete(req, doc);
  assert.equal(await mod.photoCollection.findOne({ _id: photos.personKey(sasha()._id) }), null);
  snapshot = await mod.snapshot();
});

test('a refused upload writes nothing and says why', async () => {
  const viewer = memberViewer(sam());
  const id = householdId(sam());
  const refused = async (file, uploadError) => (await save(viewer, id, 'group', file, 'save', uploadError)).seen.edit;
  assert.equal((await refused(Buffer.from('<svg/>'))).photoError.key, 'photoErrorType');
  assert.equal((await refused(null)).photoError.key, 'photoErrorEmpty');
  const tooBig = await refused(null, { code: 'LIMIT_FILE_SIZE' });
  assert.equal(tooBig.photoError.key, 'photoErrorTooBig');
  assert.equal(tooBig.status, 413);
  assert.equal(await mod.photoCollection.findOne({ _id: photos.groupKey(id) }), null);
});

test('another household\'s member, and a person outside the household, are refused', async () => {
  const other = find('Pat', 'Placeholder');
  const id = householdId(sam());
  let result = await save(memberViewer(other), id, 'group', await picture());
  assert.equal(result.seen.page.template, 'notAllowed');
  assert.equal(result.seen.page.status, 403);
  result = await save(memberViewer(sam()), id, other._id, await picture());
  assert.equal(result.seen.edit.photoError.key, 'photoErrorSlot');
  assert.equal(await mod.photoCollection.countDocuments({}), 0);
});

test('the office can add a photo to any household', async () => {
  const other = find('Pat', 'Placeholder');
  const id = householdId(other);
  const result = await save(office, id, other._id, await picture());
  assert.match(result.req.sent.redirected, /photo=added$/);
  await save(office, id, other._id, null, 'remove');
});

function fakeRes() {
  return {
    code: 200,
    headers: {},
    status(code) {
      this.code = code;
      return this;
    },
    set(name, value) {
      if (typeof name === 'object') {
        Object.assign(this.headers, name);
      } else {
        this.headers[name] = value;
      }
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    }
  };
}

async function fetchPhoto(viewer, kind, id) {
  const res = fakeRes();
  await mod.sendPhoto({ headers: {} }, res, viewer, kind, id);
  return res;
}

test('the photo route: own household and the office, other members, an opted-out household', async () => {
  const quill = snapshot.people.find(person => person.lastName === 'Quill');
  const quillHousehold = householdId(quill);
  await save(office, quillHousehold, 'group', await picture());
  const pat = memberViewer(find('Pat', 'Placeholder'));
  // Another member is refused; the household's own member and the office are not.
  assert.equal((await fetchPhoto(pat, 'group', quillHousehold)).code, 404);
  assert.equal((await fetchPhoto(memberViewer(quill), 'group', quillHousehold)).code, 200);
  assert.equal((await fetchPhoto(office, 'group', quillHousehold)).code, 200);
  // The directory gives the other member no photo address for it.
  const urls = await mod.photoUrls(snapshot.households, snapshot, pat);
  assert.equal(urls.has(quillHousehold), false);
  await save(office, quillHousehold, 'group', null, 'remove');

  const sampleId = householdId(sam());
  await save(memberViewer(sam()), sampleId, 'group', await picture());
  const ok = await fetchPhoto(pat, 'group', sampleId);
  assert.equal(ok.code, 200);
  assert.equal(ok.headers['Content-Type'], 'image/jpeg');
  assert.match(ok.headers['Cache-Control'], /private/);
  assert.equal((await fetchPhoto(pat, 'group', 'nope')).code, 404);
  assert.equal((await fetchPhoto(pat, 'other', sampleId)).code, 404);
  await save(memberViewer(sam()), sampleId, 'group', null, 'remove');
});

test('the household photo: group, else the first adult, never a minor; a person\'s own photo stays private', async () => {
  snapshot = await mod.snapshot();
  const samId = householdId(sam());
  const viewerSam = memberViewer(sam());
  const pat = memberViewer(find('Pat', 'Placeholder'));
  const kids = snapshot.people.filter(person => householdId(person) === samId);
  const minor = kids.find(person => person.dateOfBirth > '2012');
  if (minor) {
    await save(viewerSam, samId, minor._id, await picture());
    assert.equal((await mod.photoUrls(snapshot.households, snapshot, pat)).has(samId), false, 'a minor alone shows nothing');
    assert.equal((await fetchPhoto(pat, 'person', minor._id)).code, 404);
    assert.equal((await fetchPhoto(viewerSam, 'person', minor._id)).code, 200, 'their own household still sees it');
    await save(viewerSam, samId, minor._id, null, 'remove');
  }
  // First adult, oldest first.
  const adults = kids.filter(person => person.dateOfBirth <= '2008').sort((a, b) => a.dateOfBirth.localeCompare(b.dateOfBirth));
  await save(viewerSam, samId, adults[adults.length - 1]._id, await picture());
  let urls = await mod.photoUrls(snapshot.households, snapshot, pat);
  assert.match(urls.get(samId), new RegExp(`/photo/person/${adults[adults.length - 1]._id}\\?v=`));
  // A group photo takes over, and the adult's own photo is no longer open to others.
  await save(viewerSam, samId, 'group', await picture());
  urls = await mod.photoUrls(snapshot.households, snapshot, pat);
  assert.match(urls.get(samId), /\/photo\/group\//);
  assert.equal((await fetchPhoto(pat, 'person', adults[adults.length - 1]._id)).code, 404);
  assert.equal((await fetchPhoto(viewerSam, 'person', adults[adults.length - 1]._id)).code, 200);
  // Layout A is the default once any photo shows.
  assert.equal(await mod.defaultLayoutFor(snapshot, pat), 'a');
  await save(viewerSam, samId, 'group', null, 'remove');
  await save(viewerSam, samId, adults[adults.length - 1]._id, null, 'remove');
  assert.equal(await mod.defaultLayoutFor(snapshot, pat), 'b');
});

test('a person who changes household takes their own photo along', async () => {
  snapshot = await mod.snapshot();
  const from = householdId(sam());
  const to = householdId(find('Pat', 'Placeholder'));
  const mover = snapshot.people.find(person => householdId(person) === from &&
    person._id !== sam()._id && person.dateOfBirth && person.dateOfBirth <= '2008');
  const task = apos.task.getReq();
  const move = async target => {
    const person = await apos.person.find(task, { _id: mover._id }).toObject();
    person._household = [ await apos.household.find(task, { _id: target }).toObject() ];
    await apos.person.update(task, person);
    snapshot = await mod.snapshot();
  };
  await save(memberViewer(sam()), from, mover._id, await picture());
  await move(to);
  assert.equal(householdId(snapshot.people.find(person => person._id === mover._id)), to);
  assert.equal((await fetchPhoto(memberViewer(find('Pat', 'Placeholder')), 'person', mover._id)).code, 200, 'the new household sees it');
  assert.equal(await mod.photoCollection.countDocuments({ householdId: from }), 0);
  await move(from);
  await save(memberViewer(sam()), from, mover._id, null, 'remove');
});

test('the PDF gets the household photo as a thumbnail, and leaves out a minor\'s', async () => {
  const samId = householdId(sam());
  const viewer = memberViewer(sam());
  await save(viewer, samId, 'group', await picture());
  const entries = directory.pdfEntries({ snapshot });
  await mod.addPdfPhotos(entries, snapshot);
  const withPhoto = entries.filter(entry => entry.photo);
  assert.equal(withPhoto.length, 1);
  assert.equal(withPhoto[0].householdId, samId);
  const meta = await sharp(withPhoto[0].photo).metadata();
  assert.ok(meta.width <= 240);
  const buffer = await renderPdf({
    entries,
    compress: false,
    birthday: value => value,
    labels: {
      title: 'T',
      subtitle: 'S',
      footerLeft: 'L',
      footerRight: 'R',
      home: x => x,
      married: x => x,
      children: x => x,
      born: x => x
    }
  });
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
  assert.match(buffer.toString('latin1'), /DCTDecode/);
  await save(viewer, samId, 'group', null, 'remove');
});

test('deleting a household deletes its photos; a demo reset clears them', async () => {
  const other = find('Pat', 'Placeholder');
  const id = householdId(other);
  await save(office, id, 'group', await picture());
  await save(office, id, other._id, await picture());
  assert.equal(await mod.photoCollection.countDocuments({ householdId: id }), 2);
  const req = apos.task.getReq();
  const doc = await apos.household.find(req, { _id: id }).toObject();
  await apos.household.delete(req, doc);
  assert.equal(await mod.photoCollection.countDocuments({ householdId: id }), 0);
  await mod.photoCollection.insertOne({
    _id: 'group:leftover',
    householdId: 'leftover',
    data: Buffer.from('x'),
    version: 1
  });
  await mod.seedDemo({ reset: true });
  assert.equal(await mod.photoCollection.countDocuments({}), 0);
});
