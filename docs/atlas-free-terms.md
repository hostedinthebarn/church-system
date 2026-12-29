# Atlas Free (M0): production use, terms and region (LGC-227, for LGC-147)

Read on **2026-12-29**. This is a plain-language reading of MongoDB's published pages, not a legal opinion. Accepting MongoDB's terms for the church is Gary's call (legal gate).

## The short answer

- **May a church's live website use Atlas Free?** No page I read forbids it, and none permits it in so many words. The Cloud Terms of Service say nothing special about Free clusters. MongoDB's own pages describe Free as "for learning and exploring" and put "production applications" on Dedicated.
- **What could MongoDB do?** Pause or deactivate the cluster if it sits idle. Throttle it if it goes over its limits. End or suspend the account (30 days' notice for any reason, immediately in listed cases). Change or drop the Free tier. None of these is aimed at a church site, but each is allowed by the terms, and nothing promises Free clusters uptime.
- **Flex is not a safer answer on wording.** The pricing page describes Flex as "for application development and testing". Only Dedicated (from $56.94 a month) is described as "for production applications".
- **Recommendation:** keep Free as the baseline, say in the plan that it is unsupported for production and why that is acceptable (small data, our own nightly dump, an upgrade path), and move to Flex the day the limits bite or MongoDB's wording changes. [default]

## What each source says

| Source (read 2026-12-29) | What it says that matters |
|---|---|
| Cloud Terms of Service, https://www.mongodb.com/legal/terms-and-conditions/cloud (last updated 2026-10-29) | See below. |
| Atlas Free Cluster Limits, https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/ | The limits and the idle rules. See below. |
| Pricing, https://www.mongodb.com/pricing | Free: "For learning and exploring MongoDB in a cloud environment", 512 MB. FAQ: "Free Tier (M0): Best for learning and exploring, with limited resources." Flex: "For application development and testing", 5 GB, about $0.01 an hour, up to $30 a month. Dedicated: "For production applications", from $56.94 a month. "Free and Flex include free Basic Support." Backups "are not available for the Free tier." |
| Acceptable Use Policy, https://www.mongodb.com/legal/acceptable-use-policy | Only the usual bans (illegal use, abuse, spam, attacking the service). A church site is nowhere near it. |
| Customer Agreement, https://www.mongodb.com/legal/customer-agreement/june-2026 | Not the Atlas terms. It covers MongoDB's downloadable software and says free use is for "evaluation and development", not production. It does not apply to an Atlas account, which is governed by the Cloud Terms. Mentioned only so nobody quotes it by mistake. |

### Cloud Terms of Service, the clauses that decide it

- **No Free-tier clause.** The words "free", "M0" and "production" do not appear. Free is governed by the same text as paid clusters.
- **1. Cloud Services.** "We may change, suspend or discontinue any part or all of the Cloud Services", with email or website notice of a material change.
- **6(a) Termination.** MongoDB "may terminate this Agreement for any reason by providing you 30 days' advance notice". It may also end the account or suspend access *immediately* if it changes or discontinues a service, if the customer is in breach, if the use "poses a risk to the availability, functionality or security of the Cloud Services", or if the use may be unlawful.
- **6(b) After termination.** "We have no obligation to continue to store the data" in a terminated Atlas cluster or its snapshots.
- **4(c) Backups.** The customer is "responsible for ... appropriate security, protection and backup of your data".
- **7(b)(iii).** The customer may not use the service "in a way intended to avoid incurring fees or exceeding usage limits or quotas". Running a church site inside the Free limits is fine. Splitting one site over several Free clusters to dodge the limits would not be.
- **8 and 9.** Service is "AS IS" and "AS AVAILABLE", and liability is capped at what the customer paid in the last 12 months (nothing, on Free).
- **SLA.** The Cloud Terms point to MongoDB's Atlas SLA page. I did not read it, so I can't say whether Free clusters are covered. Assume not (⚠️ UNVERIFIED).

### Atlas Free Cluster Limits, the rules that can bite

- **Storage 0.5 GB** (data plus indexes, uncompressed BSON). No auto-expand. Past it, writes fail.
- **Throughput 100 operations a second.** Over that, Atlas throttles: it queues operations with a one-second cooldown, so pages get slow rather than the cluster going down.
- **Data transfer 10 GB in and 10 GB out per rolling 7 days.** Over that, Atlas throttles the network.
- **Query utilization** must stay under 100% of any five-minute period.
- **500 connections.**
- **Idle:** "Atlas may deactivate idle Free clusters as per the Terms of Service", and Atlas "pauses Free clusters after 30 days of inactivity where there are zero connections". A live site holds connections open, so this only matters if the site is off for a month. A paused cluster can be resumed unless it ran an old version Atlas can't restore.
- **No backups** except a private preview (daily, up to 4 snapshots). Our nightly `mongodump` stays the safety net.
- **No private endpoints or peering**, so the cluster is reached over the internet with an IP allow-list entry for the server.
- **MongoDB version is Atlas's choice** (8.0 now). Atlas upgrades Free clusters after several patch releases.
- **`mongodump` and `mongorestore` work** on our database. They refuse only the `admin` database and the users-and-roles and oplog options, which we don't use.

## Is there an M0 region near Dallas?

- **Listed:** MongoDB's Google Cloud page lists **Dallas, TX (GCP `us-south1`, Atlas region `US_SOUTH_1`)**, next to the Free, Flex and M10+ support columns. Azure lists `southcentralus`, "Texas, USA" (`US_SOUTH_CENTRAL`). On AWS the nearest listed regions are `us-east-2` (Ohio), `us-east-1` (Virginia) and `mx-central-1` (Querétaro); AWS has no Texas region on the list.
- **⚠️ Not confirmed that Free works in Dallas.** The Free, Flex and M10+ columns are tick marks, and the page text I could fetch drops them, so I can't see which regions carry a tick. The page says only that "some regions don't support Free clusters". The check that settles it takes a minute: in Atlas's "Create cluster" form, choose Free, then Google Cloud, and see whether Dallas is offered. If it isn't, the next-nearest are the GCP and Azure regions in the same list.

## Latency from the Linode

- **Not measured.** I have no access to the Linode or to any Atlas cluster. Gary's Linode is in Dallas, so a cluster in GCP Dallas is the same metro area but a different provider, so the traffic crosses the public internet or a peering point. My expectation is a few milliseconds, ⚠️ UNMEASURED.
- **Why it matters.** A page can run several database queries, one after the other. Each extra millisecond is paid per query, so 3 ms is fine and 40 ms (a cluster in Virginia or Ohio) is visible.
- **How to measure it:** `scripts/db-latency.js` sends 50 `ping` commands, which touch no data, and prints min, median, p95 and max. Run it on the Linode against the real cluster:

  ```
  APOS_MONGODB_URI='<the Atlas connection string>' node scripts/db-latency.js 50
  ```

  The connection string is never printed. Record the median and p95 on LGC-147, and repeat it from the restore-drill server (LGC-152). A rule of thumb to carry into the plan: a median under 10 ms needs no change; over 25 ms, try the next-nearest region or move to a database on the Linode.

## What this changes in the migration plan

1. Keep **Atlas Free** as the baseline, because nothing forbids it. Add the three real risks in plain words: MongoDB can end or pause it on notice, there's no uptime promise, and there are no built-in backups.
2. Name **Flex** as the first step up, with the honest note that MongoDB also markets Flex for development, so **Dedicated (from $56.94 a month)** is the only tier MongoDB calls production. The elders' number stays about $17 a month, and the upgrade path is shown as a range.
3. Ask MongoDB support in writing, once the church's account exists, whether a small production website on Free is acceptable. "Free and Flex include free Basic Support", so the question costs nothing. File the answer on LGC-147.
4. Add the Dallas region check and the latency run to the LGC-152 restore drill.
