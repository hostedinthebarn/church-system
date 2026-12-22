// The members directory (LGC-46): search and browse by household, household
// pages, "edit my household" for members and edit-anyone for the office, the
// change history for the office, and the Download PDF. What each person may
// see and change is decided by lib/directory.js and lib/rules.js; this module
// is the Apostrophe side: the pages, the records and the session.
//
// Members are Apostrophe `guest` users who can't touch the record types
// directly (those are office-admin only). Their edits are saved on their
// behalf through a system request, with `actingUser` set so the audit trail
// names the member who made the change.
const crypto = require('node:crypto');
const rules = require('../../lib/rules.js');
const directory = require('../../lib/directory.js');
const { canSignIn } = require('../../lib/signin.js');
const { renderPdf } = require('../../lib/directory-pdf.js');
const auditFilter = require('../../lib/audit-filter.js');
const demo = require('../../lib/demo-data.js');
const photos = require('../../lib/photos.js');
const multer = require('multer');

const BASE = '/members';

// A stored photo's bytes as a Buffer (MongoDB hands them back as Binary).
function binary(data) {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer.subarray(0, data.position));
}
const LAYOUTS = [ 'a', 'b' ];
const FORM_FIELDS = [ 'firstName', 'lastName', 'preferredName', 'dateOfBirth', 'cellphone', 'email' ];

// The edit screen's photo picker: shows the chosen picture before it is sent.
// Nothing is sent until the person taps Upload photo. Without this script the
// form still works, just with no preview.
const PHOTO_CLIENT = `
document.querySelectorAll('[data-photo-slot]').forEach(function (slot) {
  var input = slot.querySelector('.photo-input');
  var preview = slot.querySelector('.photo-preview');
  var save = slot.querySelector('.photo-save');
  if (!input) { return; }
  slot.classList.add('js');
  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    if (!file) { slot.classList.remove('chosen'); return; }
    slot.classList.add('chosen');
    if (preview && /^image\\/(jpeg|png|gif|webp)$/.test(file.type)) {
      preview.src = URL.createObjectURL(file);
      preview.hidden = false;
    } else if (preview) {
      preview.hidden = true;
    }
    if (save) { save.focus(); }
  });
});
`;

module.exports = {
  options: {
    alias: 'churchDirectory',
    // The edit and sign-out forms are plain HTML forms, so they carry their
    // own token (see checkToken) instead of Apostrophe's header.
    csrfExceptions: [ `${BASE}/household/*/edit`, `${BASE}/household/*/photo`, `${BASE}/sign-out`, `${BASE}/privacy` ],
    // Layout A shows family photos, B is a phone book. B is the default until
    // a household has a photo; then A is.
    defaultLayout: null,
    // Adults' birthdays in the PDF: the church has not said (Brynna, 11-12).
    adultBirthdaysInPdf: null
  },
  init(self) {
    // Uploaded directory photos (LGC-127). Kept in a collection of their own,
    // not as CMS images, because CMS media files are public to anyone with
    // the link; these are served only through the signed-in photo route.
    self.photoCollection = self.apos.db.collection('churchPhoto');
  },
  handlers(self) {
    return {
      'apostrophe:modulesRegistered': {
        async createPhotoIndexes() {
          await self.photoCollection.createIndex({ householdId: 1 });
        }
      },
      // A person who changes household takes their own photo along: the photo
      // is found, shown and deleted by the household stored with it.
      '@apostrophecms/doc-type:afterSave': {
        async movePhoto(req, doc) {
          if (doc.type === 'person') {
            await self.photoCollection.updateOne(
              { _id: photos.personKey(doc._id) },
              { $set: { householdId: directory.householdIdOf(doc) } }
            );
          }
        }
      },
      // A deleted person or household takes its photos with it.
      '@apostrophecms/doc-type:afterDelete': {
        async deletePhotos(req, doc) {
          if (doc.type === 'person') {
            await self.photoCollection.deleteOne({ _id: photos.personKey(doc._id) });
          } else if (doc.type === 'household') {
            await self.photoCollection.deleteMany({ householdId: doc._id });
          }
        }
      },
      // Who is signed in, for the members' toolbar on every page: the name,
      // their household and the token the Sign out form posts.
      '@apostrophecms/page:beforeSend': {
        async memberBar(req) {
          if (!req.user || !req.session) {
            return;
          }
          const viewer = await self.viewerFor(req.user);
          if (viewer) {
            req.data.memberBar = {
              // People are stored "Sample, Sam" for the directory's order; a
              // greeting reads first name first.
              name: String(viewer.name || '').replace(/^([^,]+),\s*(.+)$/, '$2 $1'),
              office: viewer.role === 'admin',
              leads: viewer.leads === true,
              householdId: viewer.householdId,
              token: self.token(req)
            };
          }
        }
      },
      'apostrophe:ready': {
        async seedDemo() {
          const mode = process.env.CHURCH_SEED_DEMO;
          if (mode === '1' || mode === 'reset') {
            await self.seedDemo({ reset: mode === 'reset' });
          }
        }
      }
    };
  },
  routes(self) {
    return {
      get: {
        [BASE]: (req, res) => res.redirect(`${BASE}/directory`),
        [`${BASE}/directory`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          return self.browsePage(req, viewer);
        },
        [`${BASE}/directory.pdf`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          return self.sendDirectoryPdf(req, res);
        },
        [`${BASE}/groups`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          return self.page(req, viewer, 'groups', { groups: await self.groupRosters(viewer) });
        },
        [`${BASE}/household/:id`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          return self.householdPage(req, viewer, req.params.id);
        },
        [`${BASE}/household/:id/edit`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          return self.editPage(req, viewer, req.params.id);
        },
        [`${BASE}/photo-client.js`]: (req, res) => {
          res.type('application/javascript').send(PHOTO_CLIENT);
        },
        [`${BASE}/photo/:kind/:id`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          return self.sendPhoto(req, res, viewer, req.params.kind, req.params.id);
        },
        // The office-wide audit page (LGC-95). Members are refused.
        [`${BASE}/audit`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          if (viewer.role !== 'admin') {
            return self.page(req, viewer, 'notAllowed', {}, 403);
          }
          return self.auditPage(req, viewer);
        },
        [`${BASE}/privacy`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res, { privacyPage: true });
          if (!viewer) {
            return null;
          }
          const next = self.privacyNext(req.query.next);
          if (!viewer.privacyPending || !viewer.personId) {
            return res.redirect(next);
          }
          return self.privacyPage(req, viewer, { next });
        }
      },
      post: {
        // A photo is added, changed or removed on its own small form, so the
        // phone's camera roll picker is the whole step. Only signed-in people
        // reach the upload parser.
        [`${BASE}/household/:id/photo`]: [
          (req, res, next) => (req.user ? self.parseUpload(req, res, next) : res.redirect('/sign-in')),
          async (req, res) => {
            const viewer = await self.requireViewer(req, res);
            if (!viewer) {
              return null;
            }
            if (!self.checkToken(req)) {
              return self.page(req, viewer, 'notAllowed', {}, 403);
            }
            return self.savePhoto(req, viewer, req.params.id);
          }
        ],
        [`${BASE}/household/:id/edit`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res);
          if (!viewer) {
            return null;
          }
          if (!self.checkToken(req)) {
            return self.page(req, viewer, 'notAllowed', {}, 403);
          }
          return self.saveEdit(req, viewer, req.params.id);
        },
        // Save the choices (or keep them as they are) and record the screen as
        // seen, through the audited save like any household edit.
        [`${BASE}/privacy`]: async (req, res) => {
          const viewer = await self.requireViewer(req, res, { privacyPage: true });
          if (!viewer) {
            return null;
          }
          if (!self.checkToken(req)) {
            return self.page(req, viewer, 'notAllowed', {}, 403);
          }
          const next = self.privacyNext(req.body.next);
          if (!viewer.personId) {
            return res.redirect(next);
          }
          const doc = await self.apos.person.find(self.apos.task.getReq(), { _id: viewer.personId }).toObject();
          if (!doc) {
            return res.redirect(next);
          }
          // "Keep as is" sends `keep`; "Save my choices" applies the ticks.
          if (!req.query.keep) {
            const ticked = [].concat(req.body.hide || []).map(String);
            doc.hiddenFields = [
              ...(doc.hiddenFields || []).filter(field => !directory.HIDEABLE.includes(field)),
              ...directory.HIDEABLE.filter(field => ticked.includes(field))
            ];
          }
          doc.privacySeenAt = new Date().toISOString();
          const system = self.apos.task.getReq();
          system.actingUser = req.user;
          await self.apos.person.update(system, doc);
          return res.redirect(next);
        },
        [`${BASE}/sign-out`]: async (req, res) => {
          if (!self.checkToken(req)) {
            return res.status(403).send('Forbidden');
          }
          await new Promise(resolve => req.session.destroy(resolve));
          return res.redirect('/');
        }
      }
    };
  },
  methods(self) {
    return {
      // ---------- who is asking ----------

      // The signed-in person as the rules want them, or null (and a redirect
      // to sign-in, or a plain refusal) when they may not use the directory.
      async requireViewer(req, res, { privacyPage = false } = {}) {
        req.res.set('Cache-Control', 'no-store');
        if (!req.user) {
          res.redirect('/sign-in');
          return null;
        }
        const viewer = await self.viewerFor(req.user);
        if (!viewer) {
          res.status(403);
          await self.page(req, null, 'notAllowed', {}, 403);
          return null;
        }
        // First sign-in (LGC-85): a member sees the privacy screen once
        // before anything else in the members area. The office is exempt.
        if (viewer.privacyPending && !privacyPage) {
          const next = req.method === 'GET' ? req.originalUrl : `${BASE}/directory`;
          res.redirect(`${BASE}/privacy?next=${encodeURIComponent(next)}`);
          return null;
        }
        return viewer;
      },
      // Where to go after the privacy screen: only back into the members area.
      privacyNext(raw) {
        const next = typeof raw === 'string' ? raw : '';
        return next.startsWith(`${BASE}/`) && !next.startsWith('//') && !next.startsWith(`${BASE}/privacy`)
          ? next
          : `${BASE}/directory`;
      },
      async privacyPage(req, viewer, { next, status = 200 } = {}) {
        const person = await self.apos.doc.db.findOne({
          _id: viewer.personId,
          type: 'person'
        });
        const household = person && await self.apos.doc.db.findOne({
          _id: directory.householdIdOf(person),
          type: 'household'
        });
        const hidden = (person && person.hiddenFields) || [];
        const values = {
          email: (person && person.email) || '',
          cellphone: (person && person.cellphone) || '',
          address: household ? directory.addressLine(household) : ''
        };
        const rows = directory.HIDEABLE
          .filter(field => values[field])
          .map(field => ({
            field,
            value: values[field],
            hidden: hidden.includes(field)
          }));
        return self.page(req, viewer, 'privacy', {
          rows,
          next,
          token: self.token(req)
        }, status);
      },
      // ---------- group leaders (LGC-173) ----------

      // The fellowship groups this person leads, each with its members as a
      // member sees them in the directory (name, email, cellphone), and
      // nothing the office keeps to itself. Read only; the office changes who
      // is in a group.
      async groupRosters(viewer) {
        if (!viewer || !viewer.personId) {
          return [];
        }
        const [ groups, people, households ] = await Promise.all([
          self.apos.doc.db.find({
            type: 'group',
            archived: { $ne: true },
            groupType: 'fellowship',
            leadersIds: viewer.personId
          }).sort({ title: 1 }).toArray(),
          self.apos.doc.db.find({
            type: 'person',
            archived: { $ne: true }
          }).toArray(),
          self.apos.doc.db.find({
            type: 'household',
            archived: { $ne: true }
          }).toArray()
        ]);
        const byId = new Map(people.map(person => [ person._id, person ]));
        const homes = new Map(households.map(household => [ household._id, household ]));
        const today = rules.todayIso();
        // A leader sees members exactly as any signed-in member does, whatever
        // their own role is.
        const as = {
          role: 'guest',
          personId: viewer.personId,
          householdId: viewer.householdId || null,
          isAdult: true
        };
        return groups.map(group => ({
          id: group.aposDocId || group._id,
          name: group.title,
          members: (group.membersIds || [])
            .map(id => byId.get(id))
            .filter(Boolean)
            .map(person => {
              const view = rules.viewPerson({
                viewer: as,
                person,
                household: homes.get(directory.householdIdOf(person)) || null,
                today
              });
              return view && {
                id: person._id,
                name: `${view.preferredName || view.firstName} ${view.lastName}`.trim(),
                email: view.email || '',
                cellphone: view.cellphone || ''
              };
            })
            .filter(Boolean)
            .sort((a, b) => a.name.localeCompare(b.name))
        }));
      },
      async groupRoster(viewer, groupId) {
        return (await self.groupRosters(viewer)).find(group => group.id === groupId) || null;
      },
      async viewerFor(user) {
        const person = user.personId
          ? await self.apos.doc.db.findOne({
            _id: user.personId,
            type: 'person',
            archived: { $ne: true }
          })
          : null;
        if (user.role === 'admin') {
          return {
            role: 'admin',
            name: user.title,
            personId: person ? person._id : null,
            householdId: person ? directory.householdIdOf(person) : null,
            isAdult: true
          };
        }
        // Checked on every request: the person may have become inactive since
        // they signed in.
        if (!person || !canSignIn(person, rules.todayIso())) {
          return null;
        }
        const leads = await self.apos.doc.db.countDocuments({
          type: 'group',
          archived: { $ne: true },
          groupType: 'fellowship',
          leadersIds: person._id
        });
        return {
          role: 'guest',
          leads: leads > 0,
          name: person.title,
          personId: person._id,
          householdId: directory.householdIdOf(person),
          isAdult: true,
          privacyPending: !person.privacySeenAt
        };
      },
      token(req) {
        if (!req.session.churchCsrf) {
          req.session.churchCsrf = crypto.randomBytes(24).toString('base64url');
        }
        return req.session.churchCsrf;
      },
      checkToken(req) {
        const sent = Buffer.from(String((req.body && req.body.token) || ''));
        const have = Buffer.from(String((req.session && req.session.churchCsrf) || ''));
        return have.length > 0 && sent.length === have.length && crypto.timingSafeEqual(sent, have);
      },

      // ---------- records ----------

      async snapshot() {
        const find = type => self.apos.doc.db.find({
          type,
          archived: { $ne: true }
        }).toArray();
        const [ households, people, relationships, groups ] = await Promise.all([
          find('household'),
          find('person'),
          find('person-relationship'),
          find('group')
        ]);
        return {
          households,
          people,
          relationships,
          groups
        };
      },
      // ---------- photos (LGC-127) ----------

      // Every stored photo as key -> version (its saved time), for the
      // households asked about, or all of them.
      async photoVersions(householdIds) {
        const found = await self.photoCollection
          .find(householdIds ? { householdId: { $in: householdIds } } : {})
          .project({
            _id: 1,
            version: 1
          })
          .toArray();
        return new Map(found.map(item => [ item._id, item.version ]));
      },
      photoSettings() {
        return photos.settings(self.site());
      },
      // household id -> the address of the photo to show for it, for this
      // viewer. The group photo; else the first listed adult's; else none. A
      // household the viewer may not see shows nothing.
      async photoUrls(households, snapshot, viewer) {
        const urls = new Map();
        if (!households.length) {
          return urls;
        }
        const versions = await self.photoVersions(households.map(household => household._id));
        const has = new Set(versions.keys());
        const byHousehold = new Map();
        for (const person of snapshot.people) {
          const id = directory.householdIdOf(person);
          byHousehold.set(id, [ ...(byHousehold.get(id) || []), person ]);
        }
        const legacy = [];
        for (const household of households) {
          const people = byHousehold.get(household._id) || [];
          if (!photos.canSeeHouseholdPhoto(viewer, household, people)) {
            continue;
          }
          const shown = photos.householdPhoto({
            household,
            people,
            has
          });
          if (!shown) {
            continue;
          }
          if (shown.kind === 'legacy') {
            legacy.push(household);
          } else {
            const key = shown.kind === 'group' ? photos.groupKey(shown.id) : photos.personKey(shown.id);
            urls.set(household._id, `${self.apos.prefix || ''}${BASE}/photo/${shown.kind}/${shown.id}?v=${versions.get(key)}`);
          }
        }
        for (const [ id, url ] of await self.legacyPhotoUrls(legacy)) {
          urls.set(id, url);
        }
        return urls;
      },
      // The photo the office chose in the CMS admin (the household's `_photo`).
      async legacyPhotoUrls(households) {
        const ids = households.flatMap(household => household.photoIds || []);
        const urls = new Map();
        if (!ids.length) {
          return urls;
        }
        const images = await self.apos.doc.db.find({
          aposDocId: { $in: ids },
          type: '@apostrophecms/image',
          aposMode: 'published'
        }).toArray();
        for (const household of households) {
          const image = images.find(item => item.aposDocId === (household.photoIds || [])[0]);
          if (image && image.attachment) {
            urls.set(household._id, self.apos.attachment.url(image.attachment, { size: 'one-third' }));
          }
        }
        return urls;
      },
      // Whether any household shows a photo to this viewer: layout A by default.
      async anyPhoto(snapshot, viewer) {
        return (await self.photoUrls(snapshot.households, snapshot, viewer)).size > 0;
      },
      // GET /members/photo/group/<householdId> or /person/<personId>.
      async sendPhoto(req, res, viewer, kind, id) {
        const notFound = () => {
          res.status(404);
          return res.send('');
        };
        if (kind !== 'group' && kind !== 'person') {
          return notFound();
        }
        const key = kind === 'group' ? photos.groupKey(id) : photos.personKey(id);
        const stored = await self.photoCollection.findOne({ _id: key });
        if (!stored) {
          return notFound();
        }
        const household = await self.apos.doc.db.findOne({
          _id: stored.householdId,
          type: 'household',
          archived: { $ne: true }
        });
        const people = household
          ? await self.apos.doc.db.find({
            type: 'person',
            householdIds: household._id,
            archived: { $ne: true }
          }).toArray()
          : [];
        let allowed;
        if (kind === 'group') {
          allowed = Boolean(household) && photos.canSeeHouseholdPhoto(viewer, household, people);
        } else {
          const person = people.find(item => item._id === id);
          const versions = await self.photoVersions([ household && household._id ]);
          allowed = Boolean(person) && photos.mayFetchPersonPhoto({
            viewer,
            person,
            household,
            people,
            has: new Set(versions.keys())
          });
        }
        if (!allowed) {
          return notFound();
        }
        const etag = `"${stored.version}"`;
        res.set({
          'Cache-Control': 'private, no-cache',
          ETag: etag,
          'X-Content-Type-Options': 'nosniff'
        });
        if (req.headers['if-none-match'] === etag) {
          return res.status(304).end();
        }
        res.set('Content-Type', stored.contentType || 'image/jpeg');
        return res.send(binary(stored.data));
      },
      // Middleware: reads the one uploaded file into memory, within the size
      // cap. A failure is left on the request for savePhoto to show.
      parseUpload(req, res, next) {
        const { maxUploadBytes } = self.photoSettings();
        multer({
          storage: multer.memoryStorage(),
          limits: {
            fileSize: maxUploadBytes,
            files: 1,
            fields: 10,
            parts: 12
          }
        }).single('photo')(req, res, error => {
          req.uploadError = error || null;
          next();
        });
      },
      // POST /members/household/<id>/photo: slot=group or a person's id,
      // action=save or remove. Allowed to the household's adults and the office.
      async savePhoto(req, viewer, id) {
        const context = await self.editContext(viewer, id);
        if (!context) {
          return self.page(req, viewer, 'notAllowed', { householdId: id }, 403);
        }
        const body = req.body || {};
        const slot = typeof body.slot === 'string' ? body.slot : '';
        const person = slot === 'group' ? null : context.people.find(item => item._id === slot);
        if (slot !== 'group' && !person) {
          return self.editPage(req, viewer, id, {
            photoError: {
              slot,
              key: 'photoErrorSlot'
            },
            status: 422
          });
        }
        const key = person ? photos.personKey(person._id) : photos.groupKey(id);
        const before = await self.photoCollection.findOne({
          _id: key
        }, { projection: { _id: 1 } });
        const remove = body.action === 'remove';
        const system = self.apos.task.getReq();
        system.actingUser = req.user;
        // The record the history entry hangs on: the person, or the household.
        const doc = person
          ? await self.apos.doc.db.findOne({
            _id: person._id,
            type: 'person'
          })
          : context.household;
        let message;
        if (remove) {
          if (!before) {
            return req.res.redirect(`${BASE}/household/${encodeURIComponent(id)}/edit`);
          }
          await self.photoCollection.deleteOne({ _id: key });
          await self.apos.churchAudit.record(system, 'update', doc, [ {
            field: 'photo',
            old: 'a photo',
            new: 'no photo'
          } ]);
          message = 'removed';
        } else {
          let clean;
          try {
            if (req.uploadError) {
              throw new photos.PhotoError(req.uploadError.code === 'LIMIT_FILE_SIZE' ? 'tooBig' : 'unreadable');
            }
            clean = await photos.cleanImage(req.file && req.file.buffer, self.photoSettings());
          } catch (error) {
            if (!(error instanceof photos.PhotoError)) {
              throw error;
            }
            return self.editPage(req, viewer, id, {
              photoError: {
                slot,
                key: {
                  empty: 'photoErrorEmpty',
                  tooBig: 'photoErrorTooBig',
                  type: 'photoErrorType',
                  unreadable: 'photoErrorUnreadable'
                }[error.code]
              },
              status: error.code === 'tooBig' ? 413 : 422
            });
          }
          await self.photoCollection.replaceOne({ _id: key }, {
            _id: key,
            householdId: id,
            contentType: clean.contentType,
            data: clean.data,
            bytes: clean.data.length,
            version: Date.now()
          }, { upsert: true });
          await self.apos.churchAudit.record(system, 'update', doc, [ {
            field: 'photo',
            old: before ? 'a photo' : 'no photo',
            new: before ? 'a different photo' : 'a photo'
          } ]);
          message = before ? 'changed' : 'added';
        }
        return req.res.redirect(`${BASE}/household/${encodeURIComponent(id)}/edit?photo=${message}`);
      },

      // ---------- wording and dates ----------

      translator(req) {
        const i18next = self.apos.i18n.i18next;
        return (key, options = {}) => i18next.t(`church:${key}`, {
          lng: req.locale,
          interpolation: { escapeValue: false },
          ...options
        });
      },
      monthDay(value, locale) {
        const match = /^(\d{2})-(\d{2})$/.exec(value || '');
        if (!match) {
          return '';
        }
        return new Date(Date.UTC(2000, Number(match[1]) - 1, Number(match[2])))
          .toLocaleDateString(locale, {
            month: 'long',
            day: 'numeric',
            timeZone: 'UTC'
          });
      },
      fullDate(iso, locale) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) {
          return '';
        }
        return new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          timeZone: 'UTC'
        });
      },
      dateTime(date, locale) {
        return new Date(date).toLocaleString(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: self.timeZone()
        });
      },
      timeZone() {
        const site = self.apos.modules['church-site'];
        return (site && site.options.site && site.options.site.timeZone) || 'America/Chicago';
      },
      site() {
        const site = self.apos.modules['church-site'];
        return (site && site.options.site) || {};
      },

      // ---------- pages ----------

      async page(req, viewer, template, data, status = 200) {
        req.res.set('Cache-Control', 'no-store');
        req.res.status(status);
        const t = self.translator(req);
        return self.sendPage(req, template, {
          ...data,
          nav: viewer
            ? {
              name: viewer.name,
              office: viewer.role === 'admin',
              householdId: viewer.householdId,
              token: self.token(req)
            }
            : null,
          t
        });
      },
      async defaultLayoutFor(snapshot, viewer) {
        return self.options.defaultLayout ||
          (await self.anyPhoto(snapshot, viewer) ? 'a' : 'b');
      },
      async browsePage(req, viewer) {
        const snapshot = await self.snapshot();
        const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
        const asked = typeof req.query.layout === 'string' ? req.query.layout : '';
        const layout = LAYOUTS.includes(asked) ? asked : await self.defaultLayoutFor(snapshot, viewer);
        const office = viewer.role === 'admin';
        const include = office
          ? {
            inactive: req.query.inactive === '1',
            visitors: req.query.visitors === '1',
            optedOut: req.query.optedOut === '1'
          }
          : {};
        const rows = directory.directoryRows({
          viewer,
          snapshot,
          query,
          include
        });
        const urls = layout === 'a' ? await self.photoUrls(snapshot.households, snapshot, viewer) : new Map();
        for (const row of rows) {
          row.photoUrl = urls.get(row.id) || '';
          row.initials = row.surname.slice(0, 2);
        }
        const letters = directory.groupByLetter(rows);
        const present = new Set(letters.map(group => group.letter));
        return self.page(req, viewer, 'directory', {
          rows,
          letters,
          rail: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => ({
            letter,
            present: present.has(letter)
          })),
          query,
          layout,
          otherLayout: layout === 'a' ? 'b' : 'a',
          include,
          office,
          searching: Boolean(query)
        });
      },
      async householdPage(req, viewer, id) {
        const snapshot = await self.snapshot();
        const household = snapshot.households.find(item => item._id === id);
        const view = household && directory.householdView({
          viewer,
          household,
          snapshot
        });
        if (!view) {
          return self.page(req, viewer, 'notFound', {}, 404);
        }
        const locale = req.locale;
        for (const person of view.people) {
          person.birthdayText = self.monthDay(person.birthday, locale);
          person.dateOfBirthText = self.fullDate(person.dateOfBirth, locale);
          person.baptismText = self.fullDate(person.baptismDate, locale);
          for (const relation of person.relations) {
            relation.anniversaryText = viewer.role === 'admin'
              ? self.fullDate(relation.anniversary, locale)
              : self.monthDay((relation.anniversary || '').slice(5), locale);
          }
        }
        const stamp = await self.lastUpdate(view);
        const history = viewer.role === 'admin' ? await self.history(view, locale) : [];
        const saved = self.apos.launder.integer(req.query.saved, -1, -1, 1000);
        const urls = await self.photoUrls([ household ], snapshot, viewer);
        await self.addPersonPhotos(viewer, household, view);
        return self.page(req, viewer, 'household', {
          household: view,
          photoUrl: urls.get(household._id) || '',
          updated: stamp && (view.own || view.office)
            ? {
              by: stamp.by && stamp.by.title,
              date: self.fullDate(stamp.at.toISOString().slice(0, 10), locale)
            }
            : null,
          history,
          saved: saved >= 0 ? saved : null
        });
      },
      // A person's own photo on the household page: only the household's own
      // adults and the office see it (their photo may also stand in for the
      // household, which the household photo above covers).
      async addPersonPhotos(viewer, household, view) {
        if (!photos.canSeeOwnPhoto(viewer, null, household)) {
          return;
        }
        const versions = await self.photoVersions([ household._id ]);
        for (const person of view.people) {
          const version = versions.get(photos.personKey(person.id));
          person.photoUrl = version ? `${self.apos.prefix || ''}${BASE}/photo/person/${person.id}?v=${version}` : '';
        }
      },
      // The newest entry made by a person, for "last updated by".
      async lastUpdate(view) {
        const ids = [ view.id, ...view.people.map(person => person.id) ];
        return self.apos.churchAudit.collection.find({
          recordId: { $in: ids },
          by: { $ne: null }
        }).sort({ at: -1 }).limit(1).next();
      },
      // Audit entries as the pages show them. A redacted entry's values are
      // already "[deleted at request]" in the trail, and its title is gone.
      auditRows(rows, locale) {
        return rows.map(entry => ({
          when: self.dateTime(entry.at, locale),
          by: entry.by ? entry.by.title : '',
          action: entry.action,
          record: entry.recordTitle || '',
          redacted: Boolean(entry.redacted),
          changes: (entry.action !== 'update' ? [] : entry.changes || []).map(change => ({
            field: change.field,
            old: directory.formatChangeValue(change.old),
            new: directory.formatChangeValue(change.new)
          }))
        }));
      },
      // The office-wide audit page: filters in the query string, newest first.
      async auditContext(req) {
        const filters = auditFilter.parseAuditQuery(req.query);
        const timeZone = self.timeZone();
        let matchedIds = [];
        if (filters.who) {
          const matched = await self.apos.doc.db.find({
            type: { $in: [ 'person', 'household' ] },
            title: {
              $regex: auditFilter.escapeRegExp(filters.who),
              $options: 'i'
            }
          }).project({ _id: 1 }).limit(500).toArray();
          matchedIds = matched.map(doc => doc._id);
        }
        const result = await self.apos.churchAudit.page(
          req,
          auditFilter.auditCriteria(filters, {
            timeZone,
            matchedIds
          }),
          {
            page: filters.page,
            pageSize: auditFilter.PAGE_SIZE
          }
        );
        const editors = await self.apos.churchAudit.editors(req);
        const params = new URLSearchParams();
        for (const key of [ 'who', 'by', 'from', 'to' ]) {
          if (filters[key]) {
            params.set(key, filters[key]);
          }
        }
        const link = page => {
          const copy = new URLSearchParams(params);
          copy.set('page', String(page));
          return `${BASE}/audit?${copy.toString()}`;
        };
        return {
          filters,
          editors,
          rows: self.auditRows(result.entries, req.locale),
          total: result.total,
          page: result.page,
          pages: result.pages,
          filtered: [ ...params ].length > 0,
          prevUrl: result.page > 1 ? link(result.page - 1) : '',
          nextUrl: result.page < result.pages ? link(result.page + 1) : ''
        };
      },
      async auditPage(req, viewer) {
        return self.page(req, viewer, 'audit', await self.auditContext(req));
      },
      // The change history for the office: every entry about the household or
      // its people, newest first.
      async history(view, locale) {
        const people = await self.apos.doc.db.find({
          type: 'person',
          householdIds: view.id
        }).project({ _id: 1 }).toArray();
        const rows = await self.apos.churchAudit.collection.find({
          recordId: { $in: [ view.id, ...people.map(person => person._id) ] }
        }).sort({ at: -1 }).limit(100).toArray();
        return self.auditRows(rows, locale);
      },

      // ---------- the edit form ----------

      async editContext(viewer, id) {
        const snapshot = await self.snapshot();
        const household = snapshot.households.find(item => item._id === id);
        if (!household || !rules.canEditHousehold(viewer, id)) {
          return null;
        }
        const today = rules.todayIso();
        const office = viewer.role === 'admin';
        const people = snapshot.people
          .filter(person => directory.householdIdOf(person) === id)
          .filter(person => office || !rules.isInactive(person))
          .sort((a, b) => Number(rules.isMinor(a.dateOfBirth, today)) - Number(rules.isMinor(b.dateOfBirth, today)) ||
            String(a.dateOfBirth).localeCompare(String(b.dateOfBirth)));
        // A household with no adults is edited by the office only.
        if (!office && !people.some(person => !rules.isMinor(person.dateOfBirth, today))) {
          return null;
        }
        return {
          household,
          people,
          office,
          today,
          // The office's Groups checklist (LGC-122); members never get it.
          groups: office ? snapshot.groups : []
        };
      },
      // The form's fields, with what was typed (or what is stored) and any
      // error for each.
      formModel({
        household, people, office, today, groups
      }, body, errors, t) {
        const errorFor = name => {
          const found = errors.find(error => error.field === name);
          return found ? t(found.key) : '';
        };
        const value = (name, stored) => (body && body[name] !== undefined ? body[name] : stored || '');
        const checked = (name, stored) => (body ? body[name] === 'on' : Boolean(stored));
        const address = household.address || {};
        return {
          office,
          title: {
            value: value('title', household.title),
            error: errorFor('title')
          },
          autoName: checked('autoName', household.autoName !== false),
          directoryOptOut: checked('directoryOptOut', household.directoryOptOut),
          homePhone: value('homePhone', household.homePhone),
          street: value('street', address.street),
          city: value('city', address.city),
          state: value('state', address.state),
          zip: value('zip', address.zip),
          people: people.map(person => {
            const prefix = `p.${person._id}.`;
            const minor = rules.isMinor(person.dateOfBirth, today);
            const hidden = person.hiddenFields || [];
            const fields = {};
            for (const name of FORM_FIELDS) {
              fields[name] = {
                name: `${prefix}${name}`,
                id: `f-${person._id}-${name}`,
                value: value(`${prefix}${name}`, person[name]),
                error: errorFor(`${prefix}${name}`)
              };
            }
            const hide = {};
            for (const name of directory.HIDEABLE) {
              hide[name] = {
                name: `${prefix}hide.${name}`,
                id: `f-${person._id}-hide-${name}`,
                checked: checked(`${prefix}hide.${name}`, hidden.includes(name))
              };
            }
            const checklist = office ? directory.groupChecklist(groups, person._id) : null;
            if (checklist && body && body[`${prefix}groupsShown`] !== undefined) {
              for (const group of [ ...checklist.fellowship, ...checklist.serving ]) {
                group.member = checked(`${prefix}group.${group.id}`, false);
              }
            }
            const groupBoxes = list => list.map(group => ({
              ...group,
              groupId: group.id,
              name: `${prefix}group.${group.id}`,
              id: `f-${person._id}-group-${group.id}`
            }));
            return {
              id: person._id,
              name: directory.fullName(person),
              groupsName: `${prefix}groupsShown`,
              eventEditor: office && !minor
                ? {
                  shown: `${prefix}eventEditorShown`,
                  name: `${prefix}eventEditor`,
                  id: `f-${person._id}-eventEditor`,
                  checked: body && body[`${prefix}eventEditorShown`] !== undefined
                    ? checked(`${prefix}eventEditor`, false)
                    : Boolean(person.eventEditor)
                }
                : null,
              groups: checklist && {
                fellowship: groupBoxes(checklist.fellowship),
                serving: groupBoxes(checklist.serving)
              },
              minor,
              self: false,
              fields,
              hide,
              status: {
                name: `${prefix}status`,
                id: `f-${person._id}-status`,
                value: value(`${prefix}status`, person.status || 'member')
              },
              inactiveReason: {
                name: `${prefix}inactiveReason`,
                id: `f-${person._id}-inactive`,
                value: value(`${prefix}inactiveReason`, person.inactiveReason || '')
              }
            };
          })
        };
      },
      async editPage(req, viewer, id, {
        body = null, errors = [], status = 200, photoError = null
      } = {}) {
        const context = await self.editContext(viewer, id);
        if (!context) {
          return self.page(req, viewer, 'notAllowed', { householdId: id }, 403);
        }
        const t = self.translator(req);
        const form = self.formModel(context, body, errors, t);
        for (const person of form.people) {
          person.self = person.id === viewer.personId;
        }
        const versions = await self.photoVersions([ id ]);
        const url = (kind, key, ownerId) => (versions.has(key)
          ? `${self.apos.prefix || ''}${BASE}/photo/${kind}/${ownerId}?v=${versions.get(key)}`
          : '');
        const legacy = await self.legacyPhotoUrls(versions.has(photos.groupKey(id)) ? [] : [ context.household ]);
        form.groupPhoto = {
          slot: 'group',
          url: url('group', photos.groupKey(id), id) || legacy.get(id) || '',
          removable: versions.has(photos.groupKey(id))
        };
        for (const person of form.people) {
          person.photo = {
            slot: person.id,
            url: url('person', photos.personKey(person.id), person.id),
            removable: versions.has(photos.personKey(person.id))
          };
        }
        const photoMessage = [ 'added', 'changed', 'removed' ].includes(req.query.photo) ? req.query.photo : '';
        return self.page(req, viewer, 'edit', {
          householdId: id,
          householdName: context.household.title,
          form,
          photoError: photoError && {
            slot: photoError.slot,
            text: t(photoError.key, { mb: Math.round(self.photoSettings().maxUploadBytes / (1024 * 1024)) })
          },
          photoMessage,
          photoMax: Math.round(self.photoSettings().maxUploadBytes / (1024 * 1024)),
          hasErrors: errors.length > 0 || Boolean(photoError)
        }, status);
      },
      async saveEdit(req, viewer, id) {
        const context = await self.editContext(viewer, id);
        if (!context) {
          return self.page(req, viewer, 'notAllowed', { householdId: id }, 403);
        }
        const patch = directory.parseHouseholdEdit({
          body: req.body || {},
          household: context.household,
          people: context.people,
          office: context.office,
          today: context.today,
          groups: context.groups
        });
        if (patch.errors.length) {
          return self.editPage(req, viewer, id, {
            body: req.body,
            errors: patch.errors,
            status: 422
          });
        }
        try {
          const count = await self.applyEdit(req, context, patch);
          return req.res.redirect(`${BASE}/household/${encodeURIComponent(id)}?saved=${count}`);
        } catch (error) {
          if (error && error.code === 'EMAIL_TAKEN') {
            return self.editPage(req, viewer, id, {
              body: req.body,
              errors: [ {
                key: 'errorEmailTaken',
                field: `p.${error.personId}.email`
              } ],
              status: 422
            });
          }
          throw error;
        }
      },
      // Saves what changed, as the signed-in person. Returns how many fields
      // changed. The edits go through a system request because members can't
      // write the record types themselves; the audit trail still names them.
      async applyEdit(req, context, patch) {
        const system = self.apos.task.getReq();
        system.actingUser = req.user;
        let count = 0;
        // Emails first, so a clash stops the save before anything is written.
        for (const change of patch.people) {
          if (change.set.email) {
            const other = await self.apos.doc.db.findOne({
              type: 'person',
              _id: { $ne: change.id },
              $or: [
                { email: change.set.email },
                { signinEmails: change.set.email }
              ]
            });
            if (other) {
              throw Object.assign(new Error('That email already belongs to another person.'), {
                code: 'EMAIL_TAKEN',
                personId: change.id
              });
            }
          }
        }
        for (const change of patch.people) {
          const doc = await self.apos.doc.db.findOne({
            _id: change.id,
            type: 'person'
          });
          const set = directory.changedFields(doc, change.set);
          if (!Object.keys(set).length) {
            continue;
          }
          Object.assign(doc, set);
          await self.apos.person.update(system, doc);
          count += Object.keys(set).length;
        }
        if (context.office) {
          count += await self.applyGroups(system, context, patch);
        }
        const household = await self.apos.doc.db.findOne({
          _id: context.household._id,
          type: 'household'
        });
        const next = {};
        if (Object.keys(directory.changedFields(household.address || {}, patch.household.address)).length) {
          next.address = {
            ...household.address,
            ...patch.household.address
          };
        }
        for (const key of [ 'homePhone', 'directoryOptOut', 'title', 'autoName' ]) {
          if (patch.household[key] !== undefined &&
            JSON.stringify(patch.household[key]) !== JSON.stringify(household[key] === undefined ? '' : household[key])) {
            next[key] = patch.household[key];
          }
        }
        // Typing a new name takes the name over from the generator.
        if (next.title !== undefined && next.autoName === undefined && household.autoName !== false) {
          next.autoName = false;
        }
        if (Object.keys(next).length) {
          Object.assign(household, next);
          await self.apos.household.update(system, household);
          count += Object.keys(next).length;
        }
        if (next.autoName === true) {
          await self.apos.household.refreshName(system, household._id);
        }
        return count;
      },

      // The Groups checklist (LGC-122). The group stays the one place that
      // holds membership: each changed group is read fresh, the person is
      // added or removed, and it is saved through the group's own update (so
      // its guards and the audit trail run). Only groups that changed are
      // written. The person also gets an audit entry, which is what shows in
      // the household's change history. Returns how many memberships changed.
      async applyGroups(system, context, patch) {
        const known = new Map(context.groups.map(group => [ group._id, group ]));
        let changed = 0;
        for (const change of patch.people) {
          if (!change.groups) {
            continue;
          }
          const person = await self.apos.doc.db.findOne({
            _id: change.id,
            type: 'person'
          });
          const wanted = new Set(change.groups.filter(id => known.has(id)));
          // Group id to title, before and as each group is saved. Compared by
          // id, since two groups may share a title; titles are for display.
          const before = new Map();
          const after = new Map();
          try {
            for (const id of known.keys()) {
              // A group update replaces the whole membership list, so two
              // saves adding different people to one group must not both read
              // the old list. Apostrophe's named lock serialises them.
              await self.apos.lock.withLock(`church-group-members:${id}`, async () => {
                const group = await self.apos.doc.db.findOne({
                  _id: id,
                  type: 'group'
                });
                if (!group) {
                  return;
                }
                const members = group.membersIds || [];
                const isMember = members.includes(change.id);
                if (isMember) {
                  before.set(id, group.title);
                  after.set(id, group.title);
                }
                if (isMember === wanted.has(id)) {
                  return;
                }
                group.membersIds = wanted.has(id)
                  ? [ ...members, change.id ]
                  : members.filter(member => member !== change.id);
                await self.apos.group.update(system, group);
                if (wanted.has(id)) {
                  after.set(id, group.title);
                } else {
                  after.delete(id);
                }
                changed++;
              });
            }
          } finally {
            // Runs even when a later group fails, so the groups already saved
            // still show in the person's history.
            const ids = map => [ ...map.keys() ].sort().join('\n');
            if (ids(before) !== ids(after)) {
              const titles = map => [ ...map.values() ].sort().join(', ');
              await self.apos.churchAudit.record(system, 'update', person, [ {
                field: 'groups',
                old: titles(before),
                new: titles(after)
              } ]);
            }
          }
        }
        return changed;
      },

      // ---------- the PDF ----------

      async sendDirectoryPdf(req, res) {
        const snapshot = await self.snapshot();
        const locale = req.locale;
        const t = self.translator(req);
        const configured = self.options.adultBirthdaysInPdf;
        const site = self.site();
        const adultBirthdays = configured !== null
          ? configured
          : !(site.directory && site.directory.adultBirthdaysInPdf === false);
        const entries = directory.pdfEntries({
          snapshot,
          adultBirthdays
        });
        await self.addPdfPhotos(entries, snapshot);
        const month = new Date().toLocaleDateString(locale, {
          month: 'long',
          year: 'numeric',
          timeZone: self.timeZone()
        });
        const buffer = await renderPdf({
          entries,
          compress: process.env.CHURCH_PDF_COMPRESS !== '0',
          birthday: value => self.monthDay(value, locale),
          labels: {
            title: t('pdfTitle', { church: site.name || '' }),
            subtitle: month,
            footerLeft: t('pdfFooterLeft', { church: site.name || '' }),
            footerRight: t('pdfFooterRight'),
            home: phone => t('pdfHome', { phone }),
            married: date => t('pdfMarried', { date }),
            children: names => t('pdfChildren', { names }),
            born: date => t('pdfBorn', { date })
          }
        });
        res.set({
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="directory.pdf"',
          'Cache-Control': 'no-store'
        });
        return res.send(buffer);
      },

      // Layout A of the PDF: each household's photo (the same one the
      // directory shows) as a small thumbnail. A photo set only in the CMS
      // admin is not drawn.
      async addPdfPhotos(entries, snapshot) {
        const versions = await self.photoVersions();
        const has = new Set(versions.keys());
        const households = new Map(snapshot.households.map(household => [ household._id, household ]));
        for (const entry of entries) {
          const household = households.get(entry.householdId);
          const shown = household && photos.householdPhoto({
            household: {
              ...household,
              photoIds: []
            },
            people: snapshot.people.filter(person => directory.householdIdOf(person) === household._id),
            has
          });
          if (!shown || shown.kind === 'legacy') {
            continue;
          }
          const stored = await self.photoCollection.findOne({ _id: shown.kind === 'group' ? photos.groupKey(shown.id) : photos.personKey(shown.id) });
          if (stored) {
            entry.photo = await photos.thumbnail(binary(stored.data));
          }
        }
      },

      // ---------- demo data ----------

      async seedDemo({ reset = false } = {}) {
        return demo.seed(self.apos, { reset });
      }
    };
  },
  tasks(self) {
    return {
      'seed-demo': {
        usage: 'Fill an empty database with made-up households for the demo.\n\nnode app church-directory:seed-demo [--reset]\n\n--reset first deletes every household, person, relationship, group, office note and away date, the sign-in users made from them and the audit trail. Only ever run it on demo data.',
        async task(argv) {
          const result = await self.seedDemo({ reset: Boolean(argv.reset) });
          // eslint-disable-next-line no-console
          console.log(result.seeded
            ? `Seeded ${result.households} households and ${result.people} people.`
            : 'The database already has households; nothing seeded. Use --reset to start over.');
        }
      }
    };
  }
};
