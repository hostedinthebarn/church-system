// Unit tests run without Apostrophe, so nothing calls church-site's start-up.
// Set the church's clock from the site config, as church-site does (LGC-103).
// Loaded before every unit test file by the test:unit script (--import).
const { setTimeZone } = require('../lib/time-zone.js');
const site = require('../sites/la-grange/config.js');

setTimeZone(site.timeZone);
