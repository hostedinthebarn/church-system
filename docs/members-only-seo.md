# Members-only events and search engines (LGC-235)

A members-only event (`publicEvent: false`) must never reach Google: no Event
JSON-LD, no page a crawler can read, no sitemap entry.

## Why it holds

- The event is saved `loginRequired`, so an anonymous visitor (a crawler) gets
  a 404 for its page (`syncVisibility` in `modules/@apostrophecms/event`).
- `eventNode` in `lib/jsonld.js` returns nothing for `publicEvent === false`,
  cancelled or not, so no page marks it up even for a signed-in member.
- The calendar leaves it out for anonymous visitors, so no list names it.
- The site has no sitemap. If one is added, the test below fails until it
  leaves members-only events out.

## Guards

- `test/jsonld.test.js`: the builder returns null for a members-only event.
- `test-db/members-only-seo.test.js`: through the real app, an anonymous
  visitor gets 404, no JSON-LD and no title on any public page; a member's page
  has no structured data; no sitemap names it. It first proves its probe finds
  the Event on a public page, so "nothing found" means something.
- `e2e/jsonld.spec.js`: the same in a real browser, with a member's address
  reopened by a visitor who is not signed in.
- `test/check-members-only-seo.test.js`: tests the check script below.

## Checking the live site from outside

```
node scripts/check-members-only-seo.js https://<the site> \
  --private /events/<a members-only event> --public /events/<a public one-off event>
```

It sends GET requests only. The private address comes from a signed-in
member's calendar (the public one never lists it). It fails if the private
address answers 200, carries an Event block, or is in a sitemap, or if the
public address is not found with an Event (the probe check).

## Evidence (2026-12-31)

The staging site (lgc.hostedinthebarn.com), fetched from outside as a visitor:

- `/events/fellowship-meal` (public): 200. The known-good probe.
- `/events/elders-meeting` (the demo members-only event): 404.
- `/calendar?month=2026-09`, the month with the demo events, lists the public
  ones and no Elders' meeting.
- `/sitemap.xml` and `/sitemap_index.xml`: 404, so there is nothing to list it in.

That fetch returns page text, not markup, so it cannot show script blocks.
Run the script above for that, once, from any machine.
