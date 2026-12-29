// La Grange Church of Christ: everything that makes this one church's site,
// kept out of the generic modules (ADR-0002: "written for any church").
// To run the system for another church, copy this folder to sites/<name>/
// and start with CHURCH_SITE=<name>.
//
// The service times and contact details are the church's published ones; the
// members, events and everything else in the POC are demo data.
module.exports = {
  name: 'La Grange Church of Christ',
  shortName: 'La Grange COC',
  city: 'La Grange, Texas',
  timeZone: 'America/Chicago',
  // The PDF's adults' birthdays: Brynna has not said yet (2026-11-12). Set
  // adultBirthdaysInPdf to false to leave them out.
  directory: {
    adultBirthdaysInPdf: true,
    // Uploaded directory photos (LGC-127): the largest file accepted, and the
    // longest edge it is shrunk to.
    photo: { maxUploadBytes: 10 * 1024 * 1024, maxEdge: 1600 }
  },
  // From the church's own site (lagrangecoc.com/location and the home page),
  // read 2026-11-13. Display only: nothing sends mail to this address.
  serviceTimes: [
    {
      label: 'Sunday Bible class',
      time: '9:00 am'
    },
    {
      label: 'Sunday worship',
      time: '10:00 am'
    },
    {
      label: 'Wednesday Bible class',
      time: '6:30 pm'
    }
  ],
  // From the church's home page, read 2026-11-13 (public-home-poc.md).
  address: '646 E Hwy 71 Business, La Grange, TX 78945',
  // The church's own map pin on the old website (its map block on /location, read
  // from the scrape on 2026-12-29). Where the map block puts its marker; the site
  // settings' Latitude and Longitude override it.
  geo: {
    latitude: 29.9089828,
    longitude: -96.8567522
  },
  // From the church's contact page, read 2026-12-29 (LGC-142). Display only.
  mailingAddress: 'P.O. Box 523, La Grange, TX 78945',
  officeHours: 'Monday to Thursday, 9am to 3pm',
  // The church's existing email sign-up (a link out; the list itself is part of
  // the go-live email decision, not the POC).
  currentSiteUrl: 'https://www.lagrangecoc.com',
  // Old addresses on that site, sent on with a 301 once this site replaces it
  // (LGC-195; LGC-142 adds the rest of the old pages). /directory was a
  // page behind a sign-in; the members directory replaces it, and signed-out
  // visitors are sent from there to sign in. Paths on this site only.
  legacyRedirects: [
    {
      from: '/directory',
      to: '/members/directory'
    },
    // The old home page is the home page here
    {
      from: '/home',
      to: '/'
    },
    // The three blog posts, from Squarespace's placeholder addresses to their titles
    {
      from: '/blog/blog-post-title-one-7xhhh',
      to: '/blog/lifting-up-our-teachers-and-students'
    },
    {
      from: '/blog/blog-post-title-three-gr2kk',
      to: '/blog/a-hub-for-harvey-relief'
    },
    {
      from: '/blog/blog-post-title-two-2jasb',
      to: '/blog/blessings-overflow-with-amen-food-pantry'
    }
  ],
  // What the import of the old site (church-site:import-site, LGC-142) leaves out,
  // and why: pages this site already has under the same address.
  siteImport: {
    // Pages that sit at the top of the menu, in this order
    top: [ '/our-mission' ],
    skip: {
      '/home': 'The home page has its own design and its own editable fields.',
      '/events': 'The events page lists the events from the calendar.',
      '/contact': 'The contact page is the contact form; its hours and mailing address go in the site settings.'
    }
  },
  // The church's sermon podcast on Apple Podcasts (podcast.md, checked 2026-08-11).
  // Read from the legacy page's own links on 2026-11-27 (LGC-100).
  social: {
    facebook: 'https://www.facebook.com/lagrangecofc',
    instagram: 'https://www.instagram.com/lgcoc/',
    youtube: 'https://www.youtube.com/channel/UCeUcv3fIlNR6Bz-ytD_zwtA/videos'
  },
  podcastUrl: 'https://podcasts.apple.com/us/podcast/id1001588165',
  mailchimpUrl: 'https://lagrangecoc.us8.list-manage.com/subscribe?u=14fc3df9d155df4b78daba87d&id=6b457556b9',
  contact: {
    email: 'info@lagrangecoc.com',
    phone: '(979) 968-5676'
  },
  // The church's hosted giving form (LGC-3: stays a link out to FellowshipOne)
  // The bulletin (LGC-61). `switches` overrides a section's print
  // default, for example { birthdays: { print: true } }; the defaults are in
  // packages/bulletin-logic/src/sections.js. `sources` supplies events and the
  // servers roster until those pieces exist (made-up demo data for now).
  // The week's birthdays and anniversaries as a slide for the announcement
  // loop (LGC-136), matching the office's own Canva slide. Minors are left
  // out unless includeMinors is switched on (Gary, 2026-12-10; LGC-137 is
  // the consent question). Hex colours: purple and gold are the theme's
  // brand and focus colours; the lilac is matched by eye to the office's
  // slide, not taken from it.
  announcements: {
    includeMinors: false,
    slide: {
      background: '#59256d',
      titleTop: '#f2b134',
      titleMain: '#c8a2d9',
      datePill: '#f2b134',
      dateInk: '#1b1b1b',
      namePill: '#ffffff',
      nameInk: '#000000'
    }
  },
  // The public contact form (LGC-190) emails this address, with the visitor
  // as Reply-To. A made-up address until the church confirms which inbox
  // the office reads; the real one is set at deploy time. Empty switches
  // the form off. `limits` can override lib/contact-form.js's DEFAULTS.
  contactForm: {
    to: 'contact-form-inbox@example.com',
    limits: {}
  },
  bulletin: {
    tagline: 'Loving God. Loving Others',
    switches: {},
    // Hand sections the church is happy to sign off empty (LGC-160), by id:
    // prayer, cover, announcements, figures. Empty: a person must write all four.
    optionalSections: [],
    sources: require('./bulletin-demo.js')
  },
  // The weekly tasks list (LGC-43). Reminders for tasks with no owner go to
  // `officeAddress`: a made-up address here, which the fake sender's outbox
  // takes. The real office address is set at deploy time. `sources` supplies
  // the live problems for system items until the events and Facebook work
  // exists (made-up demo data for now).
  tasks: {
    officeAddress: 'office@example.com',
    sources: require('./tasks-demo.js')
  },
  giveUrl: 'https://www.fellowshiponegiving.com/App/Form/3835ceb2-5e89-498b-99e0-49c89636cc43'
};
