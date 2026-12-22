# roster-logic

Pure, database-free suggested rotation for the servers roster. The rules are at the top of `src/roster.js`.

```js
import { suggestRoster } from '@church-system/roster-logic';
const { assignments, warnings } = suggestRoster({ month: '2026-12', roles, away, history });
```

Beyond the suggestion (`src/manage.js`):

- `checkRoster`: warnings on an adjusted roster (empty slot, same person twice, two roles on a Sunday, away).
- `swapSlot`, `diffAssignments`: one slot changed, and which slots changed hands (who to email).
- `checkTable`, `blockingProblems`, `fillInCandidates`, `coveredBy` (LGC-175): the Lord's Supper table. A role may carry `prayersPerSunday`, `maxNonLeaders` and `leaders`; the rotation then never seats more than `maxNonLeaders` who don't lead prayer, and `checkTable` warns per month (`non-leaders`), per Sunday after away dates (`prayer-short`, cleared by a one-Sunday fill-in from the leaders) and for serve-together sets that can't be kept (`together`, a warning only). `blockingProblems` picks out the two that stop a publish or swap. A role with none of these behaves as before. None of this appears in `layoutRoster` or `layoutText` except the fill-in names.
- `layoutRoster`, `layoutText`, `dutiesOf`: the printable list, the monthly email and a person's own duties.
- `awaySundays`: away spans to the per-Sunday list `suggestRoster` takes.
- `rosterConditions`: the weekly tasks list's "next month's roster" item, from two weeks before the month starts until it is published (shape for `syncSystemItems`).

`npm test` runs the tests and fails below 100% line, branch and function coverage.
