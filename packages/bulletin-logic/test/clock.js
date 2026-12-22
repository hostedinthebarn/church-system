// The tests' clock, imported first by every test file except zone.test.js
// (which checks the unset state). The DST cases here are written for Chicago. The package
// never assumes a zone itself (LGC-103); the app sets it from the site config.
import { setTimeZone } from '@church-system/calendar-logic';

setTimeZone('America/Chicago');
