// The tests' clock: the DST cases here are written for Chicago. The package
// never assumes a zone itself (LGC-103); the app sets it from the site config.
import { setTimeZone } from '@church-system/calendar-logic';

setTimeZone('America/Chicago');
