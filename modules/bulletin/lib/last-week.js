// "Add last week's text" (LGC-128). Two small pure functions, so they can be
// tested alone; addLastWeek is also sent to the browser as source text, so it
// must stay self-contained (no outside names).

// For each typed key, the text from the most recent bulletin dated before
// `date` that has non-blank text there. `bulletins` is any list of
// { weekOf, <key>: text }, in any order. A missed week or a blank box is
// skipped, so this may reach back further than seven days.
function lastWeekText(bulletins, date, keys) {
  const earlier = (bulletins || [])
    .filter(b => b && typeof b.weekOf === 'string' && b.weekOf < date)
    .sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1));
  const found = {};
  for (const key of keys) {
    const hit = earlier.find(b => typeof b[key] === 'string' && b[key].trim() !== '');
    if (hit) {
      found[key] = hit[key];
    }
  }
  return found;
}

// Never replaces: an empty box takes last week's text; a box with text keeps
// it and gets only those of last week's lines it doesn't already have, below.
// Lines compare exactly apart from trailing spaces; blank lines are not
// compared (and not copied into a box that has text).
function addLastWeek(current, last) {
  const now = typeof current === 'string' ? current : '';
  const before = typeof last === 'string' ? last : '';
  if (now.trim() === '') {
    return before;
  }
  const have = {};
  now.split('\n').forEach(function (line) { have[line.replace(/\s+$/, '')] = true; });
  const added = [];
  before.split('\n').forEach(function (line) {
    const clean = line.replace(/\s+$/, '');
    if (clean.trim() !== '' && !have[clean]) {
      have[clean] = true;
      added.push(clean);
    }
  });
  if (!added.length) {
    return now;
  }
  return now.replace(/\s+$/, '') + '\n' + added.join('\n');
}

module.exports = { lastWeekText, addLastWeek };
