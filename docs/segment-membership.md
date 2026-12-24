# Segment membership

How a saved segment's members are calculated, stored and kept current. The code is in `apps/api/src/segments`.

## Behavior

| Action | Membership |
| --- | --- |
| Create or change the rules or type | Calculated in the same transaction as the save |
| Rename, or resubmit the same rules, in any order | Unchanged, along with both timestamps |
| `POST /segments/:id/recalculate` | Dynamic only. Returns the updated segment |
| Daily refresh | Dynamic only, 24 hours after the last success |
| Manual segments | Never calculated; filled by [segment CSV transfers](segment-transfers.md) |

- `version` changes only on an edit, so a refresh never invalidates an open editor.
- Every member added by a calculation gets a `JOINED` row, including the first one. A duplicate starts with no history.
- Membership includes inactive subscribers when the rules match them. It is not permission to send email.

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_segment_type` | Static and manual segments can't be recalculated |
| 400 | `invalid_segment_reference` | A post, custom field or choice in the rules is gone |
| 400 | `invalid_segment_rules` | The stored rules can't be read |
| 403 | `forbidden` | The role doesn't allow it, or stopped allowing it before the change was saved |
| 409 | `version_conflict` | Someone else edited the segment. Reopen it |
| 429 | `rate_limited` | Per user and minute: 30 creates, 30 edits, 20 recalculations |
| 503 | `segment_busy` | It is being updated, or the server is busy. Try again |
| 504 | `segment_timeout` | A statement took longer than 20 seconds |

## Reviewing it

- **The diff** is one SQL statement in `segment-membership-query.ts`: match once, compare with the current members, lock the subscribers that change, then insert, delete and record history. `SegmentMembershipService.calculate` runs it and sets the timestamps. It checks the referenced posts and fields before and after, because one that disappears in between could empty the segment.
- **Same rules:** `sameRules` ignores only the order and repeats of conditions, groups and `oneOf` values. Anything else is a new definition and recalculates, including a change of upper or lower case.
- **The worker** is `segment-refresh.service.ts`. Every minute it handles up to 20 due segments, oldest first. It finds a due segment, waits for its publication's turn, then claims it. It skips a publication that stays busy until the next pass. The row lock (`FOR NO KEY UPDATE OF g SKIP LOCKED`) is the claim and lasts for the whole calculation, so replicas skip each other's work while campaign publishing (`FOR KEY SHARE`) does not wait behind a refresh. `run()` does one pass; tests call it directly.
- **Failures** roll back and keep the last good membership. The first retry is after 5 minutes. After that the wait grows with how long it has been failing, from an hour up to a day. Invalid rules or references are retried daily. The retry time is saved only if the segment hasn't changed since it was claimed.
- **Limits:** the API has ten database connections per process. Segment work uses at most eight: three previews, two calculations (rule calculations, duplicates, daily refreshes and [segment CSV transfers](segment-transfers.md)), one other change and two short reads (list, overview, members, options, the check before an edit and the worker's search). A publication gets one calculation at a time, shared with the worker. Each process has its own limits. Requests wait up to 3 seconds for a lock. The worker allows 60 seconds per statement.
- **Locks on the publication:** creating a segment keeps a foreign key lock on the publication until the calculation ends. Code that locks a publication must use `FOR NO KEY UPDATE`, which doesn't wait for that. Plain `FOR UPDATE` does, and times out. Because the weaker lock no longer waits for other inserts either, imports take it explicitly before they publish posts or add templates.
- **Tests:** `test/segment-membership.e2e-spec.ts`.

## Rollout

No migration is needed. Dynamic segments saved earlier without a calculation are picked up by the worker, up to 20 a minute per process.

Static segments saved earlier have rules but no list. They are never filled automatically, because the result is the subscribers who match *now*, not when the segment was created. Run this once from the API's directory, first to list them and then to fill them. In a shell opened with ECS Exec, set `DATABASE_URL` first, because only the container's start command does that:

```sh
export DATABASE_URL="postgresql://$DB_USER:$DB_PASSWORD@$DB_HOST:$DB_PORT/$DB_NAME"  # ECS only
node dist/initialize-static-segments.js
node dist/initialize-static-segments.js --apply
```

It only touches static segments with no calculation, no members and no history. Changing a segment's rules or type also calculates it.

## Measurements

Local PostgreSQL 17 in Docker, 2026-12-23. 150,000 subscribers (100,000 in the measured publication) and 1.1 million deliveries.

| Calculation | Time |
| --- | --- |
| Profile rule, first run, 33,333 join | 1.5 s |
| Profile rule, nothing changed | 0.04 s |
| Open rate rule, first run, 61,205 join | 3.6 s |
| Open rate rule, nothing changed | 0.7–0.9 s |
| 100,000 join | 4.5 s |
| 67,667 leave | 1.5 s |

`EXPLAIN ANALYZE` showed the matches evaluated once, and no newsletter table in the profile rule's plan. Most of a first run is foreign key checks. At this rate a first run of roughly 400,000 members would reach the 20-second limit (extrapolated, not measured).

## HTTP check

Synthetic data against the compiled API. Ada and Ben start paid, Cy starts free. `rules` is shortened here.

```text
POST /segments {"name":"Paid readers","rules":…}                    201
  {"type":"DYNAMIC","version":1,"calculatedAt":"…17:41:51.469Z","recalculateAfter":"2026-12-24T17:41:51.469Z","_count":{"members":2}}
GET /segments/:id                                                   200
  {"segment":{…,"_count":{"members":2}},"active":2,"unsubscribed":0,"openRate":null,…}
# Ben moves to free, Cy to paid
POST /segments/:id/recalculate                                      200  Cache-Control: private, no-store
  {"version":1,"calculatedAt":"…17:41:51.687Z","_count":{"members":2}}
POST /segments/:id/recalculate   (nothing changed)                  200  no new history
PATCH /segments/:id {"version":1,"name":"Paying readers","rules":…} 200  version 2, same timestamps
POST /segments/:static/recalculate                                  400  invalid_segment_type
POST …/another-publication/segments/:id/recalculate                 404  segment_not_found
  as a Contributor                                                  403  forbidden
  signed out                                                        401  unauthorized
```

`segment_membership_changes` afterwards. Cy then moved back to free, the segment was made due, and the running worker recorded the last row on its next pass:

```text
ada | JOINED | 17:41:51.469
ben | JOINED | 17:41:51.469
cy  | JOINED | 17:41:51.687
ben | LEFT   | 17:41:51.687
cy  | LEFT   | 17:42:50.589   Segment … refreshed in 10ms: 1 members, 0 joined, 1 left
```
