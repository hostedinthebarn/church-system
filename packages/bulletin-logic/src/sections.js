// The bulletin's sections, in one place (LGC-61). Each has a panel, an order
// within it, where its content comes from, and one switch: `print` (on the
// folded sheet). There is no web version of the bulletin (Gary, 2026-12-09,
// LGC-62, LGC-143). The church changes the switch here; nothing else in the
// code needs to know.
//
// source: 'hand' typed per bulletin | 'standing' set once, edited by the
// office | 'events' from the calendar | 'roster' from the servers roster |
// 'directory' birthdays and anniversaries from the directory.
//
// Birthdays and anniversaries are off everywhere: the
// real bulletin doesn't carry them (Gary, 2026-11-16).

export const SECTIONS = [
  {
    id: 'prayer',
    title: 'Prayer List',
    panel: 'flap',
    order: 1,
    source: 'hand',
    print: true,
    fields: [
      { key: 'prayerRequests', label: 'Prayer requests' },
      { key: 'continuePraying', label: 'Continue to pray for', heading: 'Continue to pray for' },
      { key: 'shutIns', label: 'Shut-ins', heading: 'Shut-ins' },
      { key: 'military', label: 'Military', heading: 'Military' }
    ]
  },
  { id: 'leadership', title: 'Leadership', panel: 'back', order: 1, source: 'standing', print: true },
  { id: 'servantLeaders', title: 'Servant Leaders', panel: 'back', order: 2, source: 'standing', print: true },
  { id: 'contact', title: 'Contact Us', panel: 'back', order: 3, source: 'standing', print: true },
  { id: 'serviceTimes', title: 'Service Times', panel: 'back', order: 4, source: 'standing', print: true },
  {
    id: 'cover',
    title: 'Welcome!',
    panel: 'cover',
    order: 1,
    source: 'hand',
    print: true,
    fields: [ { key: 'devotional', label: 'Devotional' } ]
  },
  {
    id: 'announcements',
    title: 'Announcements',
    panel: 'left',
    order: 1,
    source: 'hand',
    print: true,
    fields: [ { key: 'announcements', label: 'Announcements' } ]
  },
  { id: 'coffee', title: 'Coffee with the Minister', panel: 'left', order: 2, source: 'standing', print: true },
  {
    id: 'figures',
    title: 'Last Sunday',
    panel: 'left',
    order: 3,
    source: 'hand',
    print: true,
    fields: [
      {
        key: 'figuresDate',
        label: 'Date the figures are for',
        type: 'date'
      },
      { key: 'figures', label: 'Attendance and giving figures' }
    ]
  },
  { id: 'birthdays', title: 'Birthdays and Anniversaries', panel: 'left', order: 4, source: 'directory', print: false },
  { id: 'calendar', title: 'Mark Your Calendar', panel: 'middle', order: 1, source: 'events', print: true },
  { id: 'missions', title: 'Missions', panel: 'middle', order: 2, source: 'standing', print: true },
  { id: 'benevolence', title: 'Benevolence', panel: 'middle', order: 3, source: 'standing', print: true },
  { id: 'serving', title: 'Those Serving', panel: 'right', order: 1, source: 'roster', print: true },
  { id: 'serveCall', title: 'If You Can\'t Serve', panel: 'right', order: 2, source: 'standing', print: true }
];

// The serving roles, in print order. `slots` is how many names a Sunday has.
export const SERVING_ROLES = [
  { role: 'announcements', label: 'Announcements', slots: 1 },
  { role: 'openingPrayer', label: 'Opening prayer', slots: 1 },
  { role: 'songLeader', label: 'Song leader', slots: 1 },
  { role: 'closingPrayer', label: 'Closing prayer', slots: 1 },
  { role: 'greeters', label: 'Greeters', slots: 2 },
  { role: 'communion', label: 'Lord\'s Supper', slots: 4 }
];

// Every hand-typed field, flattened: [{ key, label, type, section }].
export function handFields(sections = SECTIONS) {
  return sections
    .filter(section => section.source === 'hand')
    .flatMap(section => section.fields.map(field => ({
      key: field.key,
      label: field.label,
      type: field.type || 'text',
      section: section.id
    })));
}

// The set-once sections' ids.
export function standingIds(sections = SECTIONS) {
  return sections.filter(section => section.source === 'standing').map(section => section.id);
}

// Applies the church's own switches over the defaults:
// `overrides = { birthdays: { print: true } }`. Unknown ids are an error so a
// typo can't quietly leave a section on.
export function withSwitches(overrides = {}, sections = SECTIONS) {
  const known = new Set(sections.map(section => section.id));
  for (const id of Object.keys(overrides)) {
    if (!known.has(id)) {
      throw new RangeError(`Unknown bulletin section "${id}"`);
    }
  }
  return sections.map(section => {
    const change = overrides[section.id] || {};
    return {
      ...section,
      print: typeof change.print === 'boolean' ? change.print : section.print
    };
  });
}

// The hand sections with nothing typed in any of their boxes (a date box
// doesn't count). `hand` is the typed values by field key. `optional` is the
// church's list of section ids it is happy to leave empty (the site config's
// bulletin.optionalSections). Sign-off waits while this list isn't empty
// (LGC-160); the tool that prefills a draft never fills these.
export function emptyHandSections(hand = {}, sections = SECTIONS, optional = []) {
  return sections
    .filter(section => section.source === 'hand' && section.print && !optional.includes(section.id))
    .filter(section => section.fields
      .filter(field => field.type !== 'date')
      .every(field => !String(hand[field.key] || '').trim()))
    .map(section => ({ id: section.id, title: section.title }));
}

// The printed hand sections whose text Claude wrote and no person has read or
// edited since (LGC-160). `draftedFields` are the flagged boxes' keys. Sign-off
// waits while this list isn't empty, whatever `optional` says: an optional
// section that Claude filled is still Claude's text on the printed sheet.
export function draftedHandSections(draftedFields = [], sections = SECTIONS) {
  return sections
    .filter(section => section.source === 'hand' && section.print)
    .filter(section => section.fields.some(field => draftedFields.includes(field.key)))
    .map(section => ({ id: section.id, title: section.title }));
}
