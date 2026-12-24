# Segment members and analytics

How a saved segment's readers are listed and how its engagement is measured. The code is in `apps/api/src/segments`. How membership itself is calculated is in [segment-membership.md](segment-membership.md).

## Reads

Paths are relative to `/v1/publications/:publicationId`. All three need `subscribers.manage` (Member, Admin or Owner), send `Cache-Control: private, no-store` and write nothing.

| Route | Returns |
| --- | --- |
| `GET /segments?q=` | Saved segments, each with `openRate`, `monthlyChange` and `lastEmailedAt` |
| `GET /segments/:id` | The segment, `active`, `unsubscribed`, `openRate`, `clickRate`, `clickToOpenRate`, `allReaders` |
| `GET /segments/:id/members?q=` | `{ items, next }`, 50 stored members at a time. Add `&after=<next>` for the next page, and leave `after` out of the first request: a blank one is refused |

- **Members** are the stored ones, whatever their status. Their names, tags, statuses and engagement are current, also in a static segment.
- **Search** matches part of the name or email, ignoring case. `%`, `_` and `\` are ordinary characters.
- **Paging** follows subscriber IDs. `after` is only a position, so the reader it names may be gone. Someone who joins below the cursor shows up in a new search.
- **Protected presets** stay out of the list. By ID, their members are readable like their overview already was.
- **Errors:** 400 `validation_failed`, 401, 403, 404 `segment_not_found`, 503 `segment_busy`, 504 `segment_timeout`.

## What the numbers mean

These are proposed product defaults. They describe **today's members** over their **lifetime** newsletters in this publication, including those from before they joined the segment.

The unit is one newsletter to one reader. Repeated opens, several links or several tags never count twice, and a click doesn't imply an open. A newsletter counts as *reached* once it was delivered, opened or clicked. Being accepted for sending is not enough.

| Field | Meaning |
| --- | --- |
| `opens`, `openSample` | "X of Y": newsletters opened, out of those reached with complete open tracking. `null` and `0` without a sample |
| `clicks` | Newsletters with an eligible click, the same number as in the rule preview |
| `lastActive` | Latest recorded open or eligible click |
| `openRate`, `clickRate` | Opened or clicked, out of those reached with complete tracking of that kind |
| `clickToOpenRate` | Of the opened newsletters where both were tracked, those also clicked |
| `monthlyChange` | Net membership change (`JOINED` minus `LEFT` in `segment_membership_changes`) from the start of the current UTC calendar month up to the request's cutoff time. `0` when nothing changed or joins and leaves cancel out; `null` for `STATIC` segments and any segment created in the current UTC month |
| `lastEmailedAt` | Latest `started_at` of this publication's sends that included the segment (`include_segments`) and sent at least one email (`sent_count > 0`); `null` otherwise. Publication-wide sends, exclude-only sends and sends with `sent_count = 0` are skipped. This includes scheduled and canceled sends and sends that fail before delivery. A duplicated segment starts at `null` |
| `allReaders` | `{ openRate, clickRate }` across the publication's lifetime sends, from the rolled-up counters on `email_sends`: `100 × sum(open_count) / sum(delivered_count)` over sends with `track_opens IS TRUE AND NOT opens_incomplete` (and likewise for clicks). Not rounded, capped at 100 when opens or clicks exceed deliveries, `null` when nothing was delivered |

- Rates are percentages from 0 to 100, not rounded. They add up all readers' newsletters before dividing, so they are not an average of each reader's rate. `null` means nothing was measured, `0` means measured and none.
- If any newsletter that reached a reader has unknown or interrupted tracking, that reader is left out of that metric only. Other readers still count. `clicks` and `lastActive` still show what was confirmed.
- Newsletters sent with tracking turned off are outside the sample. Each send keeps the settings it was sent with.
- Unsubscribe links are never clicks.

## Limits to know about

- **Repeat clicks on the same link** are not stored by ingestion, so they can't advance `lastActive`. A click on another link does.
- **A few unusual links are judged differently** by ingestion, which parses the URL, and by the stored click data, which matches its text. An old click on `/x/../unsubscribe` counts, and a click on `https://example.test?next=/unsubscribe` doesn't. This comes from the `segment_event_signals` view and affects previews and rules too. Fixing it needs a migration that recalculates stored clicks.
- **`active` counts subscriber status.** It is not a promise that a send may go out to them.
- **`openRate` here can differ from an open rate rule**, which looks at one reader and can use a time window.
- **Deleting a subscriber removes their history with them.** `segment_membership_changes` cascades on subscriber deletion, so a deletion is not counted as leaving in `monthlyChange`.
- **Editing a segment's rules shows up in `monthlyChange`.** Recalculating after a rule edit records `JOINED` and `LEFT` rows for the resulting diff, just like any other calculation.
- **`allReaders` can differ slightly from a segment that contains everyone.** It is computed from `email_sends` counters of what was delivered—including to subscribers who have left or been deleted since—and skips only sends with unknown or interrupted tracking rather than excluding a whole reader who had a gap.

## Reviewing it

- `segment-analytics-query.ts` has the analytics queries (`segmentRatesQuery`, `segmentMonthlyChangesQuery`, `segmentLastEmailedQuery`, `publicationRatesQuery`, `memberActivityQuery`, and `recentActivityQuery`). `segment-activity.ts` holds the definitions shared with the rule engine: which newsletters count, and each rate's sample, event and gap.
- The rate query measures each reader once, with the list of segments they are in, and then counts them in each. The list asks it for the open rate only. `monthlyChange` runs one query for all comparable listed segments over the `(publication_id, segment_id, occurred_at)` index, `lastEmailedAt` runs one query for all listed segments over `email_sends` (`segmentLastEmailedQuery`), and `allReaders` reads `email_sends` counters in one query. The number of queries doesn't grow with segments or readers.
- The projection on `email_deliveries` stores only the first click. The latest one is read from `email_events`, for the readers on the page only.
- Each request is one repeatable read transaction with one cutoff time, in the shared queue for short reads.
- **Tests:** `test/segment-analytics.e2e-spec.ts`.

## Measurements

Local PostgreSQL 17 in Docker with default settings, 2026-12-24. 130,000 subscribers (100,000 in the measured publication), 2.15 million deliveries and 3.4 million events. 481,639 memberships in 40 segments, 38 of them overlapping with about 10,000 members each. Times are for the whole service call, warm.

| Read | Time |
| --- | --- |
| First page of 100,000 members | 12–15 ms |
| Search matching almost everyone | 12–18 ms |
| Search matching one or nobody | 70–86 ms |
| Overview, 968 members | 0.12–0.13 s |
| Overview, 100,000 members (2 million deliveries) | 1.7–1.9 s |
| List of 40 segments | 2.8 s |
| Overview, 100,000 members, just filled and not yet analyzed | 6.5–8.5 s |

`EXPLAIN (ANALYZE, BUFFERS)` showed the member page using the primary key and the existing subscriber and event indexes. The rates read every delivery of the members, by a scan or through the subscriber index, so no index would remove that work and no migration was added.

- **Cost grows with the members' deliveries,** and to a lesser degree with how many segments they are in. The list has to measure every reader in any segment. It might reach the 20-second limit somewhere around 10 million deliveries, sooner on a smaller server. That is a rough extrapolation, not a measurement. Stored daily totals would be the next step.
- **Until PostgreSQL analyzes a newly filled `segment_members`,** it picks the slower index lookups in the last row. Autovacuum normally fixes that within minutes.
- **Slow lists hold up other reads.** A publication has one short read at a time, and all publications share two per process. These reads include the options, the overview and the check before an edit.
  - Same publication: with seven lists of 100,000 readers waiting, a members request gave up after 12 seconds with `segment_busy`.
  - Other publications: while two large ones loaded their lists, a small one's overview took up to 2.9 s instead of 18 ms.
  - Both were measured before the list was reduced to the open rate, which made its query about 20% faster. Watch for `segment_busy` and slow lists before a large rollout.

## HTTP check

Synthetic data against the compiled API. Recorded before `monthlyChange` and `allReaders` were added to `GET /segments` and `GET /segments/:id`. Ada got three newsletters, opened two and clicked two links in one. Ben got one and clicked it without a recorded open. Cy got none. IDs are shortened.

```text
GET /segments                                    200  Cache-Control: private, no-store
  [{"name":"Sixty readers",…,"_count":{"members":60},"openRate":null,"lastEmailedAt":null},
   {"name":"Empty",…,"_count":{"members":0},"openRate":null,"lastEmailedAt":null},
   {"name":"Reference",…,"_count":{"members":3},"openRate":50,"lastEmailedAt":null}]
GET /segments/:id                                200  Cache-Control: private, no-store
  {"segment":{…,"_count":{"members":3},"openRate":50,"lastEmailedAt":null},"active":1,"unsubscribed":1,"openRate":50,"clickRate":50,"clickToOpenRate":50}
GET /segments/:id/members?q=                     200  Cache-Control: private, no-store
  {"items":[
    {"id":"6a5fd4ff…","name":"Ada","email":"ada@example.test","status":"ACTIVE","tier":"PAID","source":"WEBSITE","subscribedAt":"2026-12-23T19:59:54.511Z","tags":["Engineering","VIP"],"clicks":1,"opens":2,"openSample":3,"lastActive":"2026-12-17T19:59:54.612Z"},
    {"id":"89dc6609…","name":"Ben",…,"status":"UNSUBSCRIBED","tags":[],"clicks":1,"opens":0,"openSample":1,"lastActive":"2026-12-18T19:59:54.617Z"},
    {"id":"b65c2562…","name":null,…,"status":"SUPPRESSED","tags":[],"clicks":null,"opens":null,"openSample":0,"lastActive":null}],"next":null}
GET /segments/:id/members?q=ada                  200  Ada only
GET /segments/:empty/members?q=                  200  {"items":[],"next":null}
GET /segments/:sixty/members?q=                  200  50 items, next = the last one's ID
GET /segments/:sixty/members?after=<next>        200  10 items, next = null
GET /segments/:id/members   signed out           401  unauthorized
  as a Contributor                               403  forbidden
  through another publication                    404  segment_not_found
GET /segments/:foreign/members                   404  segment_not_found
GET /segments/:id/members?after=nope             400  validation_failed, path "after"
GET /segments/nope/members                       400  validation_failed
```
