---
title: "Why a repeating event is harder to edit than to create"
description: "A church calendar stores every Sunday as its own record. That makes cancelling one Sunday a single click, and changing 'this and all after' the part that took real work."
tags: [calendar, church, software-design, how-to]
categories: [the-barn]
draft: true
---

Picture the person who keeps a small church's calendar. Sunday class and worship repeat every week, all year. One December Sunday the building is closed for a repair, so she needs to cancel that single morning. Then in January the class moves from 9:30 to 9:45, and she needs to move every Sunday from then on, without touching the ones already past.

She asked for two things that sound like one. The first turned out to be easy. The second is where the design earned its keep.

## Two ways to store "every Sunday"

A calendar can remember a repeating event in one of two ways. It can store the rule, "every Sunday at 10:00", and work out each date when someone looks. Or it can store the copies: one record for each Sunday, all labelled as belonging to the same series.

The rule is tidy, the way a line on the fridge saying "pie on the first Sunday" is tidy. The copies are more like a binder with a printed sheet for every week. Cancelling one Sunday means pulling out one sheet. Nothing else in the binder notices.

We store the copies. The church wanted each Sunday to have its own address, its own cancelled notice, and its own entry in the weekly bulletin. A rule can't give you any of those without pretending to be a copy first.

{{< figure-line src="binder-of-sunday-sheets" alt="A ring binder open on a desk, with a row of numbered Sunday sheets, one of them lifted out." caption="One sheet per Sunday. Cancelling one is pulling it out." >}}

## Cancelling one Sunday is the easy part

With a record per Sunday, "cancel this Sunday" is just editing that record. The public page says it's cancelled and stays up, so an old link still works. The feeds, the Facebook post and the bulletin all work from that one record. Nothing is deleted. That was the whole appeal, and it held up.

## "This and all after" is the hard part

The trouble starts when she changes something for the rest of the year. Now the software has to find the Sunday she's looking at, pick that one and every later one, and apply the change to each. It has to leave the earlier Sundays alone, because they've already happened.

Then come the awkward cases. Three Sundays ahead there's a one-off singing with its own title. A change to "all after" mustn't flatten it back into an ordinary Sunday. A Sunday she cancelled last month shouldn't come back to life. A new time has to become the series' new time, or the next batch of Sundays will arrive at the old one.

And the binder has to keep filling itself. A series with no end date is topped up every night so it always has 12 months of sheets ahead. The top-up copies the newest sheet that still follows the series. A sheet edited on its own is marked, so it's never used as the pattern for the next ones.

{{< figure-line src="binder-split-at-a-sheet" alt="The same binder with a tab clipped to one sheet, the sheets before it left as they were and the sheets after it taking a new stamp." caption="Everything from the tab onwards changes. Everything before it stays." >}}

## Asking the question at the right moment

The prompt itself is plain. When you save a change to an occurrence of a repeating event, the editor asks: "Change this one only, or this and all after?" The answer rides along with the save. If you pick "this one only", only that record changes, and it's marked as edited on its own. If you pick "this and all after", the same changes are carried to the later ones. A cancellation never spreads: cancelling one Sunday doesn't cancel the series.

The office's own events page asks one more question, "all events", for a change to a whole series. It's the same machinery with a third choice.

Where it stands: the prompt is in the editor, the office page has its own version, and the nightly top-up keeps open-ended series filled. It's a calendar for one congregation, so we haven't made it cleverer than that.

Next time you set up something that repeats, in any tool, try it before you rely on it. Cancel one occurrence. Then change the time for "this and all after" from a date in the middle, and check that the one you cancelled stayed cancelled.

## For the technical reader

A general reader can stop here. This is how it is built, with the names the code uses.

- **Storage.** Each occurrence is one event document in Apostrophe's event module, grouped by `eventGroupId`. The series rule is stored as JSON in `seriesRule`, and each record keeps `ruleDate`, the date the rule gave it. A moved occurrence still reports its `ruleDate`, so the top-up doesn't create it again.
- **Rules.** `packages/calendar-logic` expands a weekly or monthly rule (nth weekday, or the last) into dates. Wall-clock time stays fixed across daylight saving, so a 10:00 service is 10:00 in January and in July and the UTC instants shift.
- **Scope.** `occurrencesToChange(occurrences, atId, scope)` sorts a series by start time and returns one record for `'this'`, or the slice from that record onwards for `'following'`. An unknown id or scope throws a `RangeError`.
- **Applying it.** `editSeries(req, at, scope, changes)` clones the request with `seriesEditing: true`, so the direct-save guard skips saves it makes itself. For `'this'` it may change one-only fields and sets `seriesException`. For `'following'` it sets only the shared series fields, and a new start or end time is written back into `seriesRule`.
- **The prompt.** The editor sends `_seriesScope` in the body, or `seriesScope` in the query. `markSeriesException` runs before save: it compares the stored draft, and if a series field changed without `'following'`, it marks the record `seriesException`. Because it works on stored values, the same guard holds for REST and MCP saves, not only the admin form. `applyToFollowing` runs after save and carries the changes to later occurrences, minus `status`.
- **Top-up.** `topUp(rule, existingDates, today, months = 12)` returns the dates still missing and never one before today, so running it twice creates nothing. The server picks as its template the newest occurrence that isn't archived and isn't `seriesException`. Archived occurrences still count as existing, so a removed Sunday stays removed.
- **Credit.** The event module we build on is Apostrophe's. Our changes sit on top as an improvement to that module.
