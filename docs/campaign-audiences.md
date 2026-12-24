# Campaign audiences

How posts target saved segments when emailed to subscribers, how the preview count matches what is sent, and how the fixed recipient list behaves during delivery and retries. The audience SQL and validation live in `apps/api/src/segments/campaign-audience.ts`, the post fields and preview routes live in `apps/api/src/posts`, and the send snapshot and batch worker live in `apps/api/src/email/newsletters.service.ts`. How segment membership is calculated is in [segment-membership.md](segment-membership.md), and how segment analytics and `lastEmailedAt` work is in [segment-analytics.md](segment-analytics.md).

## Routes and post fields

Paths are relative to `/v1/publications/:publicationId`.

| Route | Permission | Roles | Returns / behavior |
| --- | --- | --- | --- |
| `POST /posts`, `PATCH /posts/:id` | `posts.edit` (`posts.publish` to set audience fields) | Owner, Admin, Member (Contributor may edit other draft fields only) | Accepts `emailAudience`, `emailIncludeSegments`, `emailExcludeSegments`; `PATCH` still requires and increments `version` |
| `GET /posts`, `GET /posts/:id` (and every other route returning a post) | `publication.read` | Owner, Admin, Member, Contributor | Always includes `emailAudience`, `emailIncludeSegments`, `emailExcludeSegments` |
| `GET /posts/audience/segments` | `subscribers.manage` | Owner, Admin, Member | `[{ id, name, members }]`: saved segments (`system_key IS NULL`) ordered by name with stored member counts; `Cache-Control: private, no-store` |
| `POST /posts/audience/preview` | `subscribers.manage` | Owner, Admin, Member | HTTP `200`, `Cache-Control: private, no-store`, body `{ audience, emailIncludeSegments, emailExcludeSegments }` (strict, all required) → `{ count }`; rate-limited to 60 requests per minute per user (`LimitPerUser`) |

- **`emailAudience`:** `'EVERYONE' | 'FREE' | 'PAID' | null`. Default `null`, which means "same as `audience`".
- **`emailIncludeSegments`, `emailExcludeSegments`:** arrays of up to 20 unique segment UUIDs each, lower-cased, default `[]`. The same segment ID may appear in both lists; excluding wins.
- **Role checks:** setting any of the three post fields (including `null` or `[]`) requires `posts.publish` (Member, Admin or Owner). A Contributor who sends any of them gets `403 forbidden` and nothing is saved. Contributors' other edits work as before and keep the stored audience untouched.
- **Segment validation:** chosen segments must exist in this publication and have `system_key IS NULL`. Otherwise create, update and preview return `400 invalid_segment` with field errors on `emailIncludeSegments` and/or `emailExcludeSegments`.
- **Repeatable reads:** `GET /posts/audience/segments` and `POST /posts/audience/preview` run through `SegmentMembershipService.read` (bounded slots, 3-second lock timeout, 20-second statement timeout, `segment_busy` / `segment_timeout`).
- **Republishing and web-only posts:** audience changes on an already-published post are saved, but never send anything (only a post's first publish emails it). Posts with `sendEmail: false` ignore the audience when published.

## Who gets an email

A post emailed with segments goes to `ACTIVE` subscribers in the publication who are in **any** of `emailIncludeSegments` (or all `ACTIVE` subscribers when `emailIncludeSegments` is empty), minus subscribers in **any** of `emailExcludeSegments`, filtered by `emailAudience ?? audience` (`EVERYONE`, `FREE` or `PAID`).

- Stored membership (`segment_members`) is used directly, the same as on the Segments page. Nothing is recalculated at preview or publish time.
- Someone in multiple included segments is counted once and emailed once.
- Non-`ACTIVE` statuses (`UNSUBSCRIBED`, `BOUNCED`, `COMPLAINED`, `SUPPRESSED`) are never counted or emailed.
- When both `emailIncludeSegments` and `emailExcludeSegments` are empty, sending works as before (no recipient snapshot rows are created; `email_sends.audience` stores `emailAudience ?? audience`).
- Preview and publish share the same SQL (`campaignAudienceQuery` in `apps/api/src/segments/campaign-audience.ts`) using set operations (`INTERSECT` / `EXCEPT`), so the preview count and the snapshotted recipient list cannot diverge in definition.

## Fixed recipient list and sending

When a post is published for the first time with `sendEmail: true` and at least one included or excluded segment:

1. **Publish transaction (`PostsService.publish` → `NewslettersService.queueForPublish`):** sets a transaction-local 20-second `lock_timeout` (`set_config('lock_timeout', '20000', true)`) as the first statement inside a 30-second transaction, so contention ends cleanly before Prisma's transaction timeout while still giving a large bulk delete (9–13 s) time to finish. It acquires the publication lock (`FOR NO KEY UPDATE`) via `lockedActor` (`apps/api/src/members/members.service.ts`) and rechecks `posts.publish` after waiting: if the caller was demoted or removed while waiting, publish fails with `403 forbidden` and nothing is published or queued. Contention and timeouts (lock timeout, deadlock, serialization, pool exhausted, expired transaction) reuse the classification in `apps/api/src/segments/segment-errors.ts` and return `503 publish_busy` instead of `500 internal_error`.
2. **Segment existence check and lock:** locks all chosen segment rows in ID order with `FOR KEY SHARE` (`WHERE publication_id = ... AND system_key IS NULL`). Because `SegmentMembershipService.lock` uses `FOR NO KEY UPDATE` and `SegmentRefreshService.refresh` uses `FOR NO KEY UPDATE OF g SKIP LOCKED`, publishing uses stored membership and does not wait behind a manual recalculation or daily refresh, while segment deletes (`DELETE`, which takes `FOR UPDATE`) still wait for an in-flight publish and writers/refreshes still exclude each other. If any included or excluded segment was deleted (including by a concurrent delete that commits first), publish fails with `400 cannot_publish` and field errors on `emailIncludeSegments` and/or `emailExcludeSegments`. Nothing is published and no send is created; a missing segment never widens the audience.
3. **Snapshot:** creates `email_sends` with `audience = emailAudience ?? audience`, `include_segments`, and `exclude_segments`, inserts the matching subscriber IDs into `email_send_recipients (send_id, subscriber_id)` in one statement, and sets `recipient_count` to the inserted row count. An audience of zero readers is allowed: the post publishes and the send finishes as `SENT` with `0` recipients.
4. **Delivery (`NewslettersService.process`):**
   - `prepare` counts active snapshotted recipients via `email_send_recipients INTERSECT subscribers` (same publication, `ACTIVE`).
   - Worker batches read from `email_send_recipients` (ordered explicitly by `pending.subscriber_id ASC` before the outer `LIMIT`, tracking a keyset cursor within a run and excluding rows already in `email_deliveries`) joined to `subscribers` (`publication_id`, `status = 'ACTIVE'`) via `JOIN LATERAL (... LIMIT 1)` so PostgreSQL always drives from `email_send_recipients` even before `ANALYZE`.
   - Editing, recalculating or deleting a segment after publish changes nothing, and readers who join afterwards are not emailed. Readers who unsubscribe, bounce, complain or are deleted in the meantime are still skipped by the existing active-status checks before each email.
   - `email_send_recipients` has a cascading FK to `email_sends` and intentionally no FK to `subscribers`, so deleted readers simply stop matching without slowing bulk deletes.
5. **Completion and retries:**
   - When a send finishes as `SENT`, its `email_send_recipients` rows are deleted in the same statement that marks the send `SENT`, **only when no unfinished delivery claim exists** (`NOT EXISTS` a row in `email_deliveries` for this send with `message_id IS NULL AND sent_at IS NULL AND error IS NULL`). If an overlapped worker still holds an unfinished batch after a lease expiry, the fixed list stays intact so a retry after that worker fails still reaches the remaining readers.
   - When a send fails (`FAILED`), its `email_send_recipients` rows are kept so `POST /email-sends/:sendId/retry` sends only to the remaining undelivered snapshotted recipients—even if the targeted segment was deleted in the meantime.
   - Sends already queued before this release have empty `include_segments` and `exclude_segments` arrays and continue to use the publication-wide query.

## `lastEmailedAt` on segments

`GET /segments` and `GET /segments/:id` return `lastEmailedAt` as the latest `started_at` of this publication's `email_sends` whose `include_segments` contains the segment ID and whose `sent_count > 0` (`null` otherwise). Sends to everyone, sends that only excluded the segment, and failed or empty sends with `sent_count = 0` do not count. Duplicating a segment starts its `lastEmailedAt` at `null`. The list endpoint computes `lastEmailedAt` for all returned segments in one query (`segmentLastEmailedQuery`).

## Errors

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `validation_failed` | Invalid `emailAudience`, non-UUID segment ID, more than 20 IDs in either array, duplicate IDs (ignoring case), missing required preview field or unknown key |
| 400 | `invalid_segment` | Segment does not exist in this publication or has a `system_key` (field error on `emailIncludeSegments` and/or `emailExcludeSegments`), on create, update or preview |
| 400 | `cannot_publish` | A chosen included or excluded segment was deleted before publish (field error on `emailIncludeSegments` and/or `emailExcludeSegments`); post stays a draft |
| 403 | `forbidden` | Contributor attempted to call an audience route (`subscribers.manage`) or set any of the three post audience fields (`posts.publish`), or caller lost `posts.publish` while waiting to publish |
| 404 | `publication_not_found` | Publication is missing or deleted, or caller is not an active member |
| 409 | `version_conflict` | Stale `version` on `PATCH /posts/:id` or `POST /posts/:id/publish`; stored audience is unchanged |
| 429 | `rate_limited` | Exceeded 60 preview requests per minute per user |
| 503 | `publish_busy` | Contention or timeout while publishing (20-second lock timeout, deadlock, serialization, pool exhausted or expired transaction); post stays a draft, retry |
| 503 | `segment_busy` | Read slot or lock timeout on `GET /posts/audience/segments` or `POST /posts/audience/preview`; retry |
| 504 | `segment_timeout` | Query exceeded the 20-second statement timeout on `GET /posts/audience/segments` or `POST /posts/audience/preview` |

## Limits to know about

- Dynamic segments are refreshed daily. When a refresh fails or is postponed, they can be more than a day old. A reader tagged today is included after the next refresh or a manual recalculation.
- The count in the preview can differ slightly from the final list if readers change in between.
- Sends without segments still pick up readers who join during the send.
- If a worker crashes while holding an unfinished delivery claim and another worker finishes the send as `SENT`, that send's `email_send_recipients` rows are kept (so an overlapping worker cannot lose them) and stay until the send or the publication is really removed from the database (deleting a publication in the app only marks it as deleted and does not remove these rows).
- **Deployment (before `pnpm migrate` has run):** requests that read posts fail, and so do the segment list (`GET /segments`) and segment details (`GET /segments/:id`), because the new columns are missing. A send that was already queued is picked up and fails to load, then is tried again once its 2-minute lease runs out, after the migration.
- **Rollback and mixed-version deploys:** the previous API version ignores `include_segments`, `exclude_segments` and `emailAudience`. Rolling back is only safe when **no** send with segments is `QUEUED`, `SENDING` or `FAILED` (a retry on the old version would email everyone in `audience`), and **no** unpublished draft has segments or an `emailAudience` (publishing it on the old version would email its whole `audience`). The two checks below only help if nothing changes in between: first make sure nobody can publish, retry or edit a post's audience (for example, take the API offline), then run both queries and confirm they return 0 rows, then start the old version. For a deployment where the old and the new version run next to each other for a moment, don't use segments or `emailAudience` until the old version has stopped.

```sql
-- 1. Any queued, active or failed send that targets segments (must return 0 rows)
SELECT id, publication_id, post_id, status
FROM email_sends
WHERE status IN ('QUEUED', 'SENDING', 'FAILED')
  AND (cardinality(include_segments) > 0 OR cardinality(exclude_segments) > 0);

-- 2. Any unpublished draft with segments or an emailAudience override (must return 0 rows)
SELECT id, publication_id, title, email_audience, email_include_segments, email_exclude_segments
FROM posts
WHERE deleted_at IS NULL
  AND published_at IS NULL
  AND (
    email_audience IS NOT NULL
    OR cardinality(email_include_segments) > 0
    OR cardinality(email_exclude_segments) > 0
  );
```

## Measured

Local runs on PostgreSQL 17 (disposable container, separate throwaway database dropped afterwards) with 200,000 subscribers (90% `ACTIVE`, 25% `PAID`), 100 segments (3 overlapping segments of 100,000 members each, 1 excluded segment of 50,000, 1 small segment of 10, and 95 segments of 500), and 2,000 `email_sends`. "Fresh" is immediately after loading with autovacuum disabled and no `ANALYZE`; "After `ANALYZE`" is after running `ANALYZE`.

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

- **Schema & migration:** `apps/api/prisma/migrations/20261224150000_campaign_audiences/migration.sql` and `Post`, `EmailSend`, `EmailSendRecipient` in `apps/api/prisma/schema.prisma`.
- **Audience SQL & locking:** `apps/api/src/segments/campaign-audience.ts`.
- **Post fields, validation & audience routes:** `apps/api/src/posts/posts.schemas.ts`, `apps/api/src/posts/posts.controller.ts`, `apps/api/src/posts/posts.service.ts` and `apps/api/src/posts/posts.module.ts`.
- **Publish snapshot & worker:** `NewslettersService.queueForPublish`, `process`, `nextSegmentBatch` and `prepare` in `apps/api/src/email/newsletters.service.ts`.
- **`lastEmailedAt`:** `segmentLastEmailedQuery` in `apps/api/src/segments/segment-analytics-query.ts` and `SegmentsService.list` / `overview` in `apps/api/src/segments/segments.service.ts`.
- **Tests:** unit tests in `apps/api/src/posts/posts.schemas.spec.ts`; end-to-end tests in `apps/api/test/campaign-audiences.e2e-spec.ts` and `apps/api/test/roles.e2e-spec.ts`.
