// The Lord's Supper table (LGC-175, from the LGC-133 decisions): the prayer rule,
// cover for each Sunday, and "serve together" sets. Pure, like roster.js.
//
// Role settings (all optional; a role with none of them is untouched by this file)
//   prayersPerSunday  how many men must be able to lead a prayer on each Sunday
//   maxNonLeaders     at most this many of the role's people don't lead prayer
//   leaders           [personId]: who leads prayer at the table
// Sets: [{ id, people: [personId, ...], roles?: [roleId] }]; no `roles` means any role.
// Fill-ins: [{ role, date, person }]: one man for one Sunday, taken from the leaders.
//
// Two kinds of finding. The prayer rule ('non-leaders', 'prayer-short') is blocking: the
// roster can't be published or swapped without an override. A set that can't be kept
// together ('together') is a warning only. Every finding carries `params` so the caller
// can word it in the reader's language; `message` is the English fallback.
import { sundaysOf } from './roster.js';

export const PRAYER_RULE_TYPES = ['non-leaders', 'prayer-short'];

export function blockingProblems(warnings) {
  return warnings.filter((w) => PRAYER_RULE_TYPES.includes(w.type));
}

const nameOf = (names, person) => names[person] ?? person;
const list = (names, people) => people.map((p) => nameOf(names, p)).join(', ');

// A role's people on one date: the holders of its slots (a monthly role's date is null).
function holders(role, date, assignments) {
  const at = role.period === 'monthly' ? null : date;
  const found = assignments.filter((a) => a.role === role.id && a.date === at && a.person);
  return [...new Set(found.map((a) => a.person))];
}

const awaySet = (away) => new Set(away.map((entry) => `${entry.person}|${entry.date}`));

export function checkTable({ month, roles, assignments, away = [], fillIns = [], sets = [], names = {} }) {
  const sundays = sundaysOf(month);
  const awayOn = awaySet(away);
  const warnings = [];

  for (const role of roles) {
    const monthly = role.period === 'monthly';
    const leaders = new Set(role.leaders ?? []);
    const where = (date) => (monthly ? ` in ${month}` : ` on ${date}`);

    if (Number.isInteger(role.maxNonLeaders)) {
      for (const date of monthly ? [null] : sundays) {
        const others = holders(role, date, assignments).filter((p) => !leaders.has(p));
        if (others.length > role.maxNonLeaders) {
          warnings.push({
            type: 'non-leaders',
            role: role.id,
            date,
            params: { role: role.name, count: others.length, max: role.maxNonLeaders, names: list(names, others), month, date },
            message: `${role.name}: ${others.length} who don't lead prayer (${list(names, others)})${where(date)}; at most ${role.maxNonLeaders}.`
          });
        }
      }
    }

    if (Number.isInteger(role.prayersPerSunday)) {
      for (const date of sundays) {
        const served = holders(role, date, assignments);
        const covering = fillIns.filter((f) => f.role === role.id && f.date === date).map((f) => f.person);
        const present = new Set([...served, ...covering].filter((p) => leaders.has(p) && !awayOn.has(`${p}|${date}`)));
        if (present.size < role.prayersPerSunday) {
          warnings.push({
            type: 'prayer-short',
            role: role.id,
            date,
            params: { role: role.name, have: present.size, need: role.prayersPerSunday, date },
            message: `${role.name}: only ${present.size} of ${role.prayersPerSunday} prayer-leaders can serve on ${date}.`
          });
        }
      }
    }

    for (const set of sets) {
      if (set.people.length > role.slots || (set.roles?.length && !set.roles.includes(role.id))) continue;
      for (const date of monthly ? [null] : sundays) {
        const down = holders(role, date, assignments);
        const count = set.people.filter((p) => down.includes(p)).length;
        if (count > 0 && count < set.people.length) {
          warnings.push({
            type: 'together',
            role: role.id,
            date,
            params: { role: role.name, names: list(names, set.people), month, date },
            message: `${role.name}: ${list(names, set.people).replace(/, ([^,]*)$/, ' and $1')} are set to serve together but are not all down${where(date)}.`
          });
        }
      }
    }
  }
  return warnings;
}

// Who the coordinator may add as a fill-in for `role` on `date`: the role's prayer-leaders
// who are not already down for it, not away that Sunday, not already a fill-in, and not
// serving any role that Sunday (a monthly role holds every Sunday). In the group's order.
export function fillInCandidates({ role, date, roles, assignments, away = [], fillIns = [] }) {
  const awayOn = awaySet(away);
  const leaders = new Set(role.leaders ?? []);
  const busy = new Set(roles.flatMap((r) => holders(r, date, assignments)));
  for (const f of fillIns) {
    if (f.role === role.id && f.date === date) busy.add(f.person);
  }
  return role.eligible.filter((p) => leaders.has(p) && !busy.has(p) && !awayOn.has(`${p}|${date}`));
}

// The men down for the role who lead prayer and are away that Sunday: who a fill-in covers.
export function coveredBy({ role, date, assignments, away = [] }) {
  const awayOn = awaySet(away);
  const leaders = new Set(role.leaders ?? []);
  return holders(role, date, assignments).filter((p) => leaders.has(p) && awayOn.has(`${p}|${date}`));
}
