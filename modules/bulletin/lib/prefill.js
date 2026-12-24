// The bulletin prefill tool for Claude on the office's computer (LGC-160).
//
// The bulletin is built by a person; Claude only starts it. This does three
// things and nothing else:
//   1. makes the week's draft if there isn't one;
//   2. fills the Announcements box from last week's, only while that box is
//      empty, keeping the items whose date hasn't passed and flagging the box
//      "drafted by Claude" until a person edits it;
//   3. reports what the church's records already fill (roster, events, the
//      set-once blocks, and birthdays when the church has switched them on)
//      and what only a person can write.
// It never writes a hand section other than that one box, never touches the
// devotional or any text a person typed, never changes the status and never
// signs off. The roster, events, set-once blocks and birthdays are drawn from
// the records each time the bulletin is shown, so there is nothing of theirs
// to store.
const logic = require('@church-system/bulletin-logic');
const rules = require('../../../lib/rules.js');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOX = 'announcements';

// What the records give for a model, with no names and no contact details:
// counts and the public wording of events.
function recordsReport(model) {
  const section = id => model.sections.find(item => item.id === id) || {};
  const groups = ((section('serving').blocks || [])[0] || {}).groups || [];
  const unfilled = model.warnings.find(warning => warning.code === 'unfilled');
  const events = ((section('calendar').blocks || [])[0] || {}).items || [];
  const birthdays = section('birthdays');
  return {
    serving: {
      sundays: groups.map(group => group.date),
      unfilledNote: unfilled ? unfilled.message : null
    },
    events: {
      inBulletin: events.map(event => ({
        title: event.title,
        when: event.when,
        status: event.statusLabel || null
      })),
      leftOut: model.eventCandidates.filter(candidate => !candidate.include).length
    },
    setOnce: model.sections
      .filter(item => item.source === 'standing')
      .map(item => ({ id: item.id, title: item.title, filled: !item.empty })),
    birthdays: birthdays.print
      ? { on: true, listed: ((birthdays.blocks || [])[0] || { items: [] }).items.length }
      : { on: false }
  };
}

// Starts the week. `self` is the bulletin module; `req` must be an admin's.
async function prefillWeek(self, req, date) {
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
    throw self.apos.error('invalid', 'Use the Sunday as YYYY-MM-DD.');
  }
  if (new Date(`${date}T12:00:00Z`).getUTCDay() !== 0) {
    throw self.apos.error('invalid', 'A bulletin is for a Sunday. Pick the Sunday it is for.');
  }
  // Everything this writes is Claude's, whoever's request called it: the
  // module flags text written under an `aposAi` request.
  const person = req;
  req = self.apos.task.getReq({
    ...(person.user ? { user: person.user } : {}),
    mode: person.mode,
    aposAi: true
  });
  let doc = await self.findWeek(req, date);
  if (doc && doc.status !== 'draft') {
    throw self.apos.error('invalid', 'That week\'s bulletin is already signed off or printed. Ask the office to reopen it before changing it.');
  }
  const created = !doc;
  const earlier = await self.find(req, { weekOf: { $lt: date } }).sort({ weekOf: -1 }).limit(12).toArray();
  const source = earlier.find(item => typeof item[BOX] === 'string' && item[BOX].trim() !== '');
  const mine = (doc && doc[BOX]) || '';

  let announcements;
  if (mine.trim() !== '') {
    announcements = {
      action: 'kept',
      note: 'The Announcements box already has text, so it was left exactly as it is.'
    };
  } else if (!source) {
    announcements = {
      action: 'nothing',
      note: 'No earlier bulletin has announcements to carry over.'
    };
  } else {
    const carry = logic.carryOver({
      previousText: source[BOX],
      previousWeek: source.weekOf,
      weekOf: date
    });
    announcements = carry.carried.length
      ? {
        action: 'filled',
        from: source.weekOf,
        carried: carry.carried,
        dropped: carry.dropped,
        note: 'Carried over from last week and flagged as drafted by Claude. The person building the bulletin checks each item and deletes any that no longer apply. Items left out because their date has passed are in `dropped`; tell the person so they can check none were wrongly left out.'
      }
      : {
        action: 'nothing',
        dropped: carry.dropped,
        note: 'Everything in last week\'s announcements has a date that has passed.'
      };
    if (announcements.action === 'filled') {
      doc = doc || {
        ...self.newInstance(),
        title: `Bulletin ${date}`,
        weekOf: date,
        status: 'draft'
      };
      doc[BOX] = carry.text;
      // The module flags the box when it saves (it flags everything Claude writes).
      req.bulletinCarried = { [BOX]: JSON.stringify(carry.carried) };
    }
  }
  if (announcements.action === 'filled') {
    doc = doc._id ? await self.update(req, doc) : await self.insert(req, doc);
  } else if (created) {
    doc = await self.insert(req, {
      ...self.newInstance(),
      title: `Bulletin ${date}`,
      weekOf: date,
      status: 'draft'
    });
  }
  const model = await self.model(req, date, doc);
  const empty = self.emptyHand(doc);
  const unread = self.unreadHand(doc);
  return {
    weekOf: date,
    created,
    status: doc.status,
    announcements,
    ...recordsReport(model),
    forAPersonToWrite: empty.map(section => section.title),
    forAPersonToRead: unread.map(section => section.title),
    readyToSignOff: empty.length === 0 && unread.length === 0,
    note: 'Claude has not written the prayer list, devotional or figures, and cannot sign off. A person builds those and signs off on the site.'
  };
}

// Adds `bulletin_prefill_week` to the MCP. The MCP package supplies the tool
// plumbing; this keeps the church's rules in the church's own code.
function registerPrefillTool(mcp, self) {
  const { z } = require('zod');
  const { Refusal } = require('@hostedinthebarn/apostrophe-mcp/lib/refusal');
  const { guarded } = require('@hostedinthebarn/apostrophe-mcp/lib/safe');
  const { fitResult } = require('@hostedinthebarn/apostrophe-mcp/lib/text');
  mcp.addTool({
    name: 'bulletin_prefill_week',
    title: 'Start a week\'s bulletin',
    description: 'Starts one week\'s bulletin draft for the person building it. Leave weekOf out for the coming Sunday. ' +
      'It carries over last week\'s announcements that still apply, only into an empty Announcements box, and flags them ' +
      'as drafted by Claude. It then reports what the church\'s records already fill (the serving roster, events, the ' +
      'set-once blocks, birthdays if the church has them on) and which sections only a person can write. It never ' +
      'writes the prayer list, devotional or figures, never changes text a person typed, and cannot sign off. ' +
      'A bulletin already signed off or printed is refused.',
    inputSchema: { weekOf: z.string().regex(DATE_RE, 'Use the date as YYYY-MM-DD.').optional() },
    readOnly: false,
    handler: guarded(async (_capped, input, ctx) => {
      const req = mcp.actingReq(ctx.user);
      if (!self.apos.permission.isAdmin(req)) {
        throw new Refusal('Only the office can build the bulletin.');
      }
      const date = input.weekOf || rules.bulletinSunday();
      const report = await prefillWeek(self, req, date);
      ctx.audit({
        docType: self.name,
        weekOf: date,
        created: report.created,
        changed: report.announcements.action === 'filled' ? [ BOX ] : []
      });
      return fitResult(report);
    })
  });
}

module.exports = { prefillWeek, registerPrefillTool, recordsReport };
