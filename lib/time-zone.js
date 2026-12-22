// The church's time zone, from the site config's `timeZone` (LGC-103). Set
// once at start-up by church-site; everything else asks timeZone(). Setting
// it here also sets the pure packages' clock, so the calendar, the tasks
// week, the bulletin and lib/ all agree. An unset or unknown zone stops the
// app at start-up rather than quietly running on someone else's clock.
const calendar = require('@church-system/calendar-logic');
const tasks = require('@church-system/tasks-logic');

function setTimeZone(name) {
  calendar.setTimeZone(name);
  tasks.setTimeZone(name);
}

function timeZone() {
  return calendar.timeZone();
}

module.exports = { setTimeZone, timeZone };
