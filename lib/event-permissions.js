// Who may do what to an event (LGC-173), as plain functions with no database
// and no Apostrophe, so every rule can be tested on its own.
//
// An "actor" is { office, eventEditor, led } where `led` is the ids of the
// fellowship groups the person leads. Three kinds of people can change events:
//
// - the office: everything;
// - a member-editor (person.eventEditor): any event except a regular service;
// - a group leader: events whose stored `forGroup` is a group they lead.
//
// A person can be both. The decision is always made on the STORED event, never
// on what the request says it is: a leader can't claim an event is theirs.
// Neither role can delete, touch a regular service, set `notifyFacebook`, or
// move an event to another group. Whatever concerns people, groups, office
// notes or directory status is outside events altogether and stays office only.

const NONE = Object.freeze({
  office: false,
  eventEditor: false,
  led: Object.freeze([])
});

const OFFICE = Object.freeze({
  office: true,
  eventEditor: true,
  led: Object.freeze([])
});

function actorFrom({
  office = false, eventEditor = false, led = []
} = {}) {
  return {
    office: Boolean(office),
    eventEditor: Boolean(eventEditor),
    led: [ ...new Set(led) ]
  };
}

function leads(actor, groupId) {
  return Boolean(groupId) && actor.led.includes(groupId);
}

// Anyone who may use the event editor at all.
function canUseEditor(actor) {
  return actor.office || actor.eventEditor || actor.led.length > 0;
}

// Whether the stored event can be edited or cancelled by the actor.
function canEditEvent(actor, event) {
  if (actor.office) {
    return true;
  }
  if (!event || event.regularService || event.archived) {
    return false;
  }
  return actor.eventEditor || leads(actor, event.forGroup);
}

function canDeleteEvent(actor) {
  return actor.office;
}

// Only a group's leader may send its notice; being a member-editor doesn't
// make anyone a leader.
function canNotify(actor, event) {
  return actor.office || (Boolean(event) && leads(actor, event.forGroup));
}

// The group choices the actor may put on a NEW event. The office can pick any
// group or none. A leader must pick one of their own (so no "none"). A
// member-editor who leads nothing gets no group choice.
function groupChoices(actor, groups) {
  if (actor.office) {
    return {
      groups,
      none: true
    };
  }
  const own = groups.filter(group => actor.led.includes(group.id));
  return {
    groups: own,
    none: actor.eventEditor
  };
}

const same = (a, b) => (a || '') === (b || '');

// Why the actor may not save `after` over `before` (null for a new event), or
// null when it is allowed. `after` is what would be stored. A reason is a
// short English sentence for the log; the page shows a general refusal.
function refusal(actor, before, after) {
  if (actor.office) {
    return null;
  }
  if (!canUseEditor(actor)) {
    return 'You may not change events.';
  }
  if (after.regularService || (before && before.regularService)) {
    return 'Regular services are changed by the office.';
  }
  if (!before) {
    const group = after.forGroup || '';
    if (group) {
      if (!leads(actor, group)) {
        return 'You can only make an event for a group you lead.';
      }
      return null;
    }
    if (!actor.eventEditor) {
      return actor.led.length > 1
        ? 'Pick one of the groups you lead.'
        : 'An event you make has to be for the group you lead.';
    }
    return null;
  }
  if (!canEditEvent(actor, before)) {
    return 'You may not change this event.';
  }
  if (!same(before.forGroup, after.forGroup)) {
    return 'Only the office moves an event to another group.';
  }
  if (Boolean(before.archived) !== Boolean(after.archived)) {
    return 'Only the office deletes events.';
  }
  if ((before.notifyFacebook !== false) !== (after.notifyFacebook !== false)) {
    return 'Only the office turns the Facebook post on or off.';
  }
  return null;
}

// What the page may offer for one stored event.
function capabilities(actor, event) {
  const edit = canEditEvent(actor, event);
  return {
    edit,
    cancel: edit,
    remove: canDeleteEvent(actor),
    notify: canNotify(actor, event),
    // Whether the "regular service" box is shown for this event.
    regular: actor.office
  };
}

module.exports = {
  NONE,
  OFFICE,
  actorFrom,
  canUseEditor,
  canEditEvent,
  canDeleteEvent,
  canNotify,
  capabilities,
  groupChoices,
  leads,
  refusal
};
