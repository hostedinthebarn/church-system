// Starts the real app modules against a throwaway database. MongoDB is the
// church system's database; the address comes from APOS_MONGODB_URI, as in CI.
const path = require('node:path');
const t = require('apostrophe/test-lib/util.js');
const { setTimeZone } = require('../lib/time-zone.js');

// The church's clock, as church-site sets it at start-up, but now: some
// tests work out "today" before they start the app (LGC-103).
setTimeZone(require('../sites/la-grange/config.js').timeZone);

// `top` is for Apostrophe's own top-level options, such as `baseUrl`.
async function start(extra = {}, top = {}) {
  return t.create({
    ...top,
    // Makes Apostrophe look for our modules/ folder at the repo root.
    root: {
      filename: path.join(__dirname, '..', 'app.js'),
      require
    },
    modules: {
      // Holds the interface strings (the church: namespace), so messages built
      // from them, such as the sign-in email, read as they do in the real app.
      'church-site': { options: { site: require('../sites/la-grange/config.js') } },
      'email-signup-widget': {},
      'church-audit': {},
      'church-demo': { options: { enabled: true } },
      person: {},
      household: {},
      'person-relationship': {},
      group: {},
      'office-note': {},
      'away-date': {},
      '@apostrophecms/event': {},
      '@apostrophecms/event-page': {},
      'church-calendar': {},
      'church-events-widget': {},
      'serving-role': {},
      'serve-together': {},
      roster: {},
      'bulletin-standing': {},
      bulletin: {},
      'church-directory': {},
      tasks: {},
      'content-page': {},
      'church-contact': {},
      'church-contact-form-widget': {},
      'church-section-widget': {},
      'church-columns-widget': {},
      'church-image-widget': {},
      'church-image-text-widget': {},
      'church-button-widget': {},
      'church-divider-widget': {},
      'church-gallery-widget': {},
      'church-video-widget': {},
      'church-map-widget': {},
      'church-audio-widget': {},
      'church-cards-widget': {},
      'blog-post': {},
      'blog-page': {},
      'church-social-links-widget': {},
      'church-give-button-widget': {},
      ...extra
    }
  });
}

async function makeHousehold(apos, req, extra = {}) {
  return apos.household.insert(req, {
    ...apos.household.newInstance(),
    title: 'Placeholder',
    ...extra
  });
}

async function makePerson(apos, req, household, extra = {}) {
  return apos.person.insert(req, {
    ...apos.person.newInstance(),
    firstName: 'Jo',
    lastName: 'Smith',
    dateOfBirth: '1980-05-01',
    householdIds: [ household._id ],
    ...extra
  });
}

async function auditFor(apos, recordId) {
  return apos.churchAudit.collection.find({ recordId }).sort({ at: 1 }).toArray();
}

module.exports = {
  start,
  destroy: t.destroy,
  makeHousehold,
  makePerson,
  auditFor
};
