# Campaign audiences

How posts target saved segments when emailed to subscribers, when the preview count can change, and how the fixed recipient list behaves during delivery and retries. The audience SQL and validation live in `apps/api/src/segments/campaign-audience.ts`, the post fields and preview routes live in `apps/api/src/posts`, and the send snapshot and batch worker live in `apps/api/src/email/newsletters.service.ts`. How segment membership is calculated is in [segment-membership.md](segment-membership.md), and how segment analytics and `lastEmailedAt` work is in [segment-analytics.md](segment-analytics.md).

## Routes and post fields

Paths are relative to `/v1/publications/:publicationId`.

| Route | Permission | Roles | Returns / behavior |
| --- | --- | --- | --- |
| `POST /posts`, `PATCH /posts/:id` | `posts.edit` (`posts.publish` to set audience fields) | Owner, Admin, Member (Contributor may edit other draft fields only) | Accepts `emailAudience`, `emailIncludeSegments`, `emailExcludeSegments`; `PATCH` still requires and increments `version` |
| `GET /posts`, `GET /posts/:id` (and every other route returning a post) | `publication.read` | Owner, Admin, Member, Contributor | Always includes `emailAudience`, `emailIncludeSegments`, `emailExcludeSegments` |
| `POST /posts/:id/send` | `posts.publish` | Owner, Admin, Member | Queues a send with the saved segment IDs. The body contains `version`, `audience`, and optional `scheduledAt` and `timeZone`. |
| `GET /email-sends`, `GET /email-sends/:id` | `analytics.read` | Owner, Admin, Member | Send records include `includeSegments` and `excludeSegments`. |
| `GET /posts/audience/segments` | `subscribers.manage` | Owner, Admin, Member | `[{ id, name, members }]`: saved segments (`system_key IS NULL`) ordered by name with stored member counts; `Cache-Control: private, no-store` |
| `POST /posts/audience/preview` | `subscribers.manage` | Owner, Admin, Member | HTTP `200`, `Cache-Control: private, no-store`, body `{ audience, emailIncludeSegments, emailExcludeSegments }` (strict, all required) → `{ count }`; rate-limited to 60 requests per minute per user (`LimitPerUser`) |

- **`emailAudience`:** `'EVERYONE' | 'FREE' | 'PAID' | null`. When set, the Send window must choose the same audience. When null, Send accepts any tier in its request.
- **`emailIncludeSegments`, `emailExcludeSegments`:** arrays of up to 20 unique segment UUIDs each, lower-cased, default `[]`. The same segment ID may appear in both lists; excluding wins.
- **Role checks:** setting any of the three post fields (including `null` or `[]`) requires `posts.publish` (Member, Admin or Owner). A Contributor who sends any of them gets `403 forbidden` and nothing is saved. Contributors' other edits work as before and keep the stored audience untouched.
- **Segment validation:** chosen segments must exist in this publication and have `system_key IS NULL`. Otherwise create, update and preview return `400 invalid_segment` with field errors on `emailIncludeSegments` and/or `emailExcludeSegments`.
- **Repeatable reads:** `GET /posts/audience/segments` and `POST /posts/audience/preview` run through `SegmentMembershipService.read` (bounded slots, 3-second lock timeout, 20-second statement timeout, `segment_busy` / `segment_timeout`).
- **Publish and Send:** Publish puts the post on the website. Send starts the email flow. A post with Email turned off cannot be sent.

## Who gets an email

A post emailed with segments goes to `ACTIVE` subscribers in the publication who are in **any** of `emailIncludeSegments` (or all `ACTIVE` subscribers when `emailIncludeSegments` is empty), minus subscribers in **any** of `emailExcludeSegments`, filtered by the tier chosen in the Send window (`EVERYONE`, `FREE` or `PAID`).

- Stored membership (`segment_members`) is used directly, the same as on the Segments page. Preview, queueing and preparation read stored membership without recalculating segment rules.
- Someone in multiple included segments is counted once and emailed once.
- Non-`ACTIVE` statuses (`UNSUBSCRIBED`, `BOUNCED`, `COMPLAINED`, `SUPPRESSED`) are never counted or emailed.
- When both arrays are empty, the worker selects active readers from the publication by tier.
- Preview, the queue count and the recipient snapshot share the same audience SQL in `campaign-audience.ts`.

## Fixed recipient list and sending

1. **Queue.** Send copies the saved segment IDs and the request's tier onto the send. It locks the publication and rechecks the caller's role after waiting. It checks the segments under `FOR KEY SHARE` and counts eligible readers. If the count is zero, Send returns `409 no_recipients`. The fixed list is still empty while the email waits.
2. **Prepare.** When the send is due, the worker locks the segments again and reads their current members. A reader who joins a chosen segment before this point can receive the email. Changes to the draft's segment fields apply to a future Send. The worker publishes the saved post version, writes the fixed recipient list, sets the recipient count, and saves the prepared email in one transaction. If a segment is missing, the worker fails the send and releases the post to its previous state. The writer can correct the audience and send again. If membership is now empty, the post is published and the send finishes as `SENT` with zero recipients.
3. **Deliver.** The worker reads the fixed list in batches. A change to a segment after preparation has no effect on this send. The worker takes a pacing turn and claims one reader immediately before delivering the email. A claim requires an active subscriber in the same publication. The list has no foreign key to subscribers, so bulk deletes do not have to rewrite it.
4. **Retry or finish.** A failed send keeps the list. A retry uses the same list after segment edits or deletion and clears only claims whose error confirms the email failed. Claims with an unknown outcome stay. A segment send can finish only when every eligible reader on its list has a delivery row. Finishing clears the list except for claims with neither a provider message ID nor a send time. Those rows cover in-flight or refused emails and stay available for retry until the send is removed.

Publish, Send, unpublish, remove, test emails outside your verified account address, and send preparation use a 20-second lock timeout inside a 30-second transaction. Cancel and reschedule lock the post row and can proceed while a bulk delete holds the publication lock.

## `lastEmailedAt` on segments

`GET /segments` and `GET /segments/:id` return `lastEmailedAt` as the latest `started_at` of this publication's `email_sends` whose `include_segments` contains the segment ID and whose `sent_count > 0` (`null` otherwise). Sends to everyone, sends that only excluded the segment, and scheduled, canceled, failed-before-start or empty sends with `sent_count = 0` do not count. Duplicating a segment starts its `lastEmailedAt` at `null`. The list endpoint computes `lastEmailedAt` for all returned segments in one query (`segmentLastEmailedQuery`).

## Errors

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `validation_failed` | Invalid `emailAudience`, non-UUID segment ID, more than 20 IDs in either array, duplicate IDs (ignoring case), missing required preview field or unknown key |
| 400 | `invalid_segment` | Segment does not exist in this publication or has a `system_key` (field error on `emailIncludeSegments` and/or `emailExcludeSegments`), on create, update or preview |
| 400 | `cannot_publish` | A chosen included or excluded segment was deleted before Send (field error on `emailIncludeSegments` and/or `emailExcludeSegments`); post stays a draft |
| 403 | `forbidden` | Contributor attempted to call an audience route (`subscribers.manage`) or set any of the three post audience fields (`posts.publish`), or caller lost `posts.publish` while waiting to publish or send |
| 404 | `publication_not_found` | Publication is missing or deleted, or caller is not an active member |
| 409 | `version_conflict` | Stale `version` on `PATCH /posts/:id` or `POST /posts/:id/publish` or `/send` |
| 409 | `audience_mismatch` | The Send window tier differs from the saved email audience |
| 409 | `no_recipients` | There are no eligible readers when Send is requested |
| 429 | `rate_limited` | Exceeded 60 preview requests per minute per user |
| 503 | `audience_unavailable` | The send guards are unavailable while the database is being updated |
| 503 | `publish_busy` | Contention or timeout while publishing or queueing a send |
| 503 | `segment_busy` | Read slot or lock timeout on `GET /posts/audience/segments` or `POST /posts/audience/preview`; retry |
| 504 | `segment_timeout` | Query exceeded the 20-second statement timeout on `GET /posts/audience/segments` or `POST /posts/audience/preview` |

## Limits to know about

- Dynamic segments are refreshed daily. When a refresh fails or is postponed, they can be more than a day old. A reader tagged today is included after the next refresh or a manual recalculation.
- The count in the preview can differ slightly from the final list if readers change in between.
- Sends without segments still pick up readers who join during the send.
- Rows kept for unfinished or refused claims are removed when the send is deleted. Soft-deleting the publication keeps its send records.
## Deployment

Wait for `cdk deploy` to finish and for the old API task to stop. Run `pnpm migrate` when no newsletter is sending. Post and segment pages that read the new columns can return errors until those columns exist. The worker cannot claim due sends until the audience columns exist, so those emails stay queued.

The migration `20261225130000_protect_segment_deliveries` installs the delivery guard first. The migration `20261225130100_protect_segment_sends` installs the send guards. Each runs in its own transaction. Targeted saves return `503 audience_unavailable` until both send guards are enabled.

If a lock failure rolls a guard migration back, Prisma records the failure and blocks later deploys. Once the lock is clear, mark the failed migration rolled back with `prisma migrate resolve --rolled-back <name>`, then run `pnpm migrate` again. On ECS, invoke the migration task with a different command to run `migrate resolve`. The `migrate.sh` task runs `migrate deploy`.

## Rollback to the original Send window

The original worker can still deliver ordinary sends. Before the send guards are installed, the new API refuses targeted saves. This remains true if a guard migration fails. After the guards are installed, the original worker skips every queued or sending segment send. Waiting sends have a separate marker, and active and expired segment leases are stored about 1,000 years ahead.

The database refuses new sends that omit the post's segments or disagree with its saved tier. The old API also tries to clear the protected lease on retry, so the database refuses the retry. A new delivery claim requires a reader on the fixed list. A duplicate claim can reach the conflict check even after that reader's list row has been cleaned up.

This query inventories the segment sends that would wait for the new code to return, including failed sends that need the new retry endpoint.

```sql
SELECT id, publication_id, post_id, status, scheduled_at
FROM email_sends
WHERE status IN ('QUEUED', 'SENDING', 'FAILED')
  AND (cardinality(include_segments) > 0 OR cardinality(exclude_segments) > 0)
ORDER BY created_at;
```

## Measured

The earlier publish-based snapshot implementation was measured on PostgreSQL 17 (disposable container, separate throwaway database dropped afterwards) with 200,000 subscribers (90% `ACTIVE`, 25% `PAID`), 100 segments (3 overlapping segments of 100,000 members each, 1 excluded segment of 50,000, 1 small segment of 10, and 95 segments of 500), and 2,000 `email_sends`. "Fresh" is immediately after loading with autovacuum disabled and no `ANALYZE`; "After `ANALYZE`" is after running `ANALYZE`.

| Operation | Target | Fresh (no `ANALYZE`) | After `ANALYZE` |
| --- | --- | --- | --- |
| Preview: 3 overlapping included (100k each) − 1 excluded (50k) (116,925 matched) | < 2 s | 244.4 ms | 170.1 ms |
| Preview: excluded only (50k) (134,896 matched) | < 2 s | 79.2 ms | 79.8 ms |
| Preview: 1 segment of 10 | < 2 s | 49.6 ms | 25.3 ms |
| Publish end-to-end (large audience, 116,925 recipients inserted) | < 10 s | 1.67 s | 1.57 s |
| `SENT` cleanup (delete 116,925 `email_send_recipients` rows) | — | 39.2 ms | 80.9 ms |
| Worker batch: start of 100,000-reader send (no cursor) | < 0.5 s | 37.8 ms | 0.8 ms |
| Worker batch: near end of 100,000-reader send (no cursor / after restart) | < 0.5 s | 51.0 ms | 36.4 ms |
| Worker batch: near end of 100,000-reader send (with keyset cursor) | < 0.5 s | 19.4 ms | 0.2 ms |
| Worker batch: 10-reader segment | < 0.5 s | 7.0 ms | 2.1 ms |
| `GET /posts/audience/segments` (100 segments) | — | 72.7 ms | 24.4 ms |
| `GET /segments` (100 segments, 2,000 sends) | — | 550.9 ms | 293.7 ms |
| `segmentLastEmailedQuery` alone (100 segments, 2,000 sends) | — | 2.8 ms | 2.1 ms |

`EXPLAIN (ANALYZE, BUFFERS)` confirmed:

- `campaignAudienceQuery` uses `HashSetOp Intersect` and `HashSetOp Except` in both fresh and analyzed states, avoiding quadratic nested loops when `subscribers` or `segment_members` has no statistics.
- `nextSegmentBatch` (with explicit outer `ORDER BY pending.subscriber_id ASC`) uses `Merge Anti Join` at the start (`Index Only Scan` after `ANALYZE`, zero sort) and `Hash Anti Join` (no cursor) or `Nested Loop Anti Join` (`Index Only Scan`, with cursor after `ANALYZE`) near the end, followed by 50 primary-key lookups into `subscribers` via `JOIN LATERAL (... LIMIT 1)`, with no extra full sort beyond the inner plan.
- `audienceSegmentsQuery` groups `segment_members` once per publication instead of running one count per segment.

## Reviewing it

- **Schema & migration:** `apps/api/prisma/migrations/20261224150000_campaign_audiences/migration.sql` and `Post`, `EmailSend`, `EmailSendRecipient` in `apps/api/prisma/schema.prisma`. The delivery guard is in `20261225130000_protect_segment_deliveries`. The lease and audience guards are in `20261225130100_protect_segment_sends`.
- **Audience SQL & locking:** `apps/api/src/segments/campaign-audience.ts`.
- **Post fields, validation & audience routes:** `apps/api/src/posts/posts.schemas.ts`, `apps/api/src/posts/posts.controller.ts`, `apps/api/src/posts/posts.service.ts` and `apps/api/src/posts/posts.module.ts`.
- **Send queue & worker:** `NewslettersService.queue`, `process`, `nextSegmentBatch` and `prepare` in `apps/api/src/email/newsletters.service.ts`.
- **`lastEmailedAt`:** `segmentLastEmailedQuery` in `apps/api/src/segments/segment-analytics-query.ts` and `SegmentsService.list` / `overview` in `apps/api/src/segments/segments.service.ts`.
- **Tests:** unit tests in `apps/api/src/posts/posts.schemas.spec.ts`; end-to-end tests in `apps/api/test/campaign-audiences.e2e-spec.ts` and `apps/api/test/roles.e2e-spec.ts`.
