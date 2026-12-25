// Sign-up slots on an event (LGC-174, from the LGC-132 decisions): "Greeter × 2",
// "Desserts × 6". Plain functions for the rules; the module (event-office)
// stores the sign-ups, sends the mail and writes the audit.
//
// A slot is { _id, name, count } on the occurrence itself, so each date of a
// repeating event has its own and a sign-up never carries to another date. A
// sign-up is { _id, eventId, slotId, rsvpId, name, state, at }: `state` is
// 'filled' (one of the places) or 'offered' (the slot was full; the organiser
// sees the offer and can move it in).

const SLOT_MAX = 20;
const NAME_MAX = 80;
const COUNT_MAX = 50;
const ID = /^[\w-]{1,40}$/;

class SlotError extends Error {
  constructor(message) {
    super(message);
    this.name = 'invalid';
    this.field = 'slots';
  }
}

// The slots as the editor form sends them, checked. Rows with no name are
// dropped (an empty "add a slot" row). `makeId` gives a new slot its id.
function readSlots(raw, makeId) {
  if (raw === undefined || raw === null || raw === '') {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new SlotError('The slots didn\'t come through. Reload the page and try again.');
  }
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const row = item && typeof item === 'object' ? item : {};
    const name = typeof row.name === 'string' ? row.name.trim().replace(/\s+/g, ' ') : '';
    if (!name) {
      continue;
    }
    if (name.length > NAME_MAX) {
      throw new SlotError(`A slot's name can be up to ${NAME_MAX} letters.`);
    }
    const count = Number(row.count);
    if (!Number.isInteger(count) || count < 1 || count > COUNT_MAX) {
      throw new SlotError(`Each slot needs between 1 and ${COUNT_MAX} places.`);
    }
    const given = typeof row.id === 'string' ? row.id : row._id;
    const id = typeof given === 'string' && ID.test(given) && !seen.has(given) ? given : makeId();
    seen.add(id);
    out.push({
      _id: id,
      name,
      count
    });
  }
  if (out.length > SLOT_MAX) {
    throw new SlotError(`Up to ${SLOT_MAX} slots on one event.`);
  }
  return out;
}

// The comparable form of a slot list: what the editor can change, in order.
function slotKey(slots) {
  return JSON.stringify((slots || []).map(slot => [ slot._id, slot.name, slot.count ]));
}

// Ordered first come, first served.
const byTime = (a, b) => String(a.at).localeCompare(String(b.at)) || String(a._id).localeCompare(String(b._id));

// 'filled' while the slot has a place left, else 'offered'.
function placeFor(slot, signups) {
  const filled = (signups || []).filter(s => s.slotId === slot._id && s.state === 'filled').length;
  return filled < slot.count ? 'filled' : 'offered';
}

// Two people taking the last place at the same moment both land 'filled'.
// The later ones beyond the count become offers: returns their ids.
function overflow(slot, signups) {
  const filled = (signups || []).filter(s => s.slotId === slot._id && s.state === 'filled').sort(byTime);
  return filled.slice(slot.count).map(s => s._id);
}

// Each slot with its names and open places. Only names: never an email, a
// phone or an address. `organiser` adds the offers and the sign-up ids the
// organiser's buttons need; `rsvpId` marks the reader's own sign-ups.
function slotView(slots, signups, { organiser = false, rsvpId = null } = {}) {
  return (slots || []).map(slot => {
    const mine = (signups || []).filter(s => s.slotId === slot._id).sort(byTime);
    const filled = mine.filter(s => s.state === 'filled');
    const offered = mine.filter(s => s.state === 'offered');
    const own = rsvpId ? mine.find(s => s.rsvpId === rsvpId) : null;
    const view = {
      id: slot._id,
      name: slot.name,
      count: slot.count,
      open: Math.max(0, slot.count - filled.length),
      names: filled.map(s => s.name),
      mine: own ? own.state : null
    };
    if (organiser) {
      view.filled = filled.map(s => ({
        id: s._id,
        name: s.name
      }));
      view.offered = offered.map(s => ({
        id: s._id,
        name: s.name
      }));
    }
    return view;
  });
}

// The slot ids the answer page sent (one checkbox per slot, name="slot"),
// kept to the event's own slots.
function readChoice(body, slots) {
  const raw = body && body.slot;
  const given = Array.isArray(raw) ? raw : (raw ? [ raw ] : []);
  const known = new Set((slots || []).map(slot => slot._id));
  return [ ...new Set(given.filter(id => typeof id === 'string' && known.has(id))) ];
}

// What changes when `rsvpId` asks for exactly `wanted`: the sign-ups to add
// and the ones to drop. An offer stays an offer; it isn't re-asked.
function plan(signups, rsvpId, wanted) {
  const held = (signups || []).filter(s => s.rsvpId === rsvpId);
  const heldIds = new Set(held.map(s => s.slotId));
  return {
    add: wanted.filter(id => !heldIds.has(id)),
    drop: held.filter(s => !wanted.includes(s.slotId))
  };
}

// The printed sheet for the foyer table: each slot's names, then a blank line
// for every open place.
function sheetRows(slots, signups) {
  return slotView(slots, signups).map(slot => ({
    name: slot.name,
    count: slot.count,
    lines: [ ...slot.names, ...Array(slot.open).fill('') ]
  }));
}

// What a publish changed that the people who answered need to hear about:
// 'cancelled', 'postponed', 'changed' (date, time or place), or null.
const MOVES = [ 'startDate', 'endDate', 'startTime', 'endTime', 'allDay', 'place' ];
function changeKind(before, after) {
  if (!before || !after) {
    return null;
  }
  if (after.status === 'cancelled') {
    return before.status === 'cancelled' ? null : 'cancelled';
  }
  // Newly postponed (LGC-157): told once, with no new date to give.
  if (after.status === 'postponed') {
    return before.status === 'postponed' ? null : 'postponed';
  }
  const norm = value => (value === undefined || value === null ? '' : value);
  const moved = MOVES.some(key => (key === 'allDay'
    ? Boolean(before[key]) !== Boolean(after[key])
    : norm(before[key]) !== norm(after[key])));
  return moved ? 'changed' : null;
}

// The confirmation (decision 8a): what the person signed up for, and their
// link to change it. `taken` and `offered` are slot names.
function confirmation(person, data, t) {
  const lines = [ data.title, data.when ];
  if (data.place) {
    lines.push(data.place);
  }
  lines.push('');
  if (data.taken.length) {
    lines.push(t('church:slotMailTaken', { slots: data.taken.join(', ') }));
  }
  if (data.offered.length) {
    lines.push(t('church:slotMailOffered', { slots: data.offered.join(', ') }));
  }
  if (data.rsvpUrl) {
    lines.push('', t('church:slotMailChange', { url: data.rsvpUrl }));
  }
  lines.push('', t('church:groupNoticeFooter', data));
  return {
    to: person.email,
    subject: t('church:slotMailSubject', data),
    text: [ t('church:groupNoticeHello', { name: person.preferredName || person.firstName || '' }), '', ...lines ].join('\n')
  };
}

// The change or cancellation email (decision 8b) to someone who answered.
function changeNotice(person, data, t) {
  const postponed = data.kind === 'postponed';
  const cancelled = data.kind === 'cancelled' || postponed;
  const line = { cancelled: 'rsvpChangeCancelledLine', postponed: 'rsvpChangePostponedLine' }[data.kind] || 'rsvpChangeMovedLine';
  const subject = { cancelled: 'rsvpChangeSubjectCancelled', postponed: 'rsvpChangeSubjectPostponed' }[data.kind] || 'rsvpChangeSubjectMoved';
  const lines = [ t(`church:${line}`), '', data.title, data.when ];
  if (data.place) {
    lines.push(data.place);
  }
  if (data.slots && data.slots.length && !cancelled) {
    lines.push('', t('church:slotMailTaken', { slots: data.slots.join(', ') }));
  }
  if (data.rsvpUrl && !cancelled) {
    lines.push('', t('church:slotMailChange', { url: data.rsvpUrl }));
  }
  lines.push('', t('church:groupNoticeFooter', data));
  return {
    to: person.email,
    subject: t(`church:${subject}`, data),
    text: [ t('church:groupNoticeHello', { name: person.preferredName || person.firstName || '' }), '', ...lines ].join('\n')
  };
}

module.exports = {
  SLOT_MAX,
  NAME_MAX,
  COUNT_MAX,
  SlotError,
  readSlots,
  slotKey,
  placeFor,
  overflow,
  slotView,
  readChoice,
  plan,
  sheetRows,
  changeKind,
  confirmation,
  changeNotice
};
