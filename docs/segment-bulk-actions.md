# Segment bulk actions

How operators tag, untag, unsubscribe or permanently delete every stored member of a segment. The route, validation and service orchestration live in `apps/api/src/segments`; the durable opt-out helper and its integration with CSV imports and website signups live in `apps/api/src/subscribers`. How segment membership is calculated is in [segment-membership.md](segment-membership.md), and how CSV imports and exports work is in [segment-transfers.md](segment-transfers.md).

## Behavior

`POST /v1/publications/:publicationId/segments/:segmentId/bulk` returns HTTP `200` with `Cache-Control: private, no-store` and `{ count }`, the number of readers changed by this request. It is rate-limited to 20 requests per minute per user (`LimitPerUser`).

| Action | Request body | Permission | Roles | Targets |
| --- | --- | --- | --- | --- |
| `tag` | `{ action: "tag", tag }` | `subscribers.manage` | Member, Admin, Owner | Any user-created `DYNAMIC`, `STATIC` or `MANUAL` segment |
| `untag` | `{ action: "untag", tag }` | `subscribers.manage` | Member, Admin, Owner | Any user-created `DYNAMIC`, `STATIC` or `MANUAL` segment |
| `unsubscribe` | `{ action: "unsubscribe", confirmed: true }` | `subscribers.remove` | Admin, Owner | Any user-created `DYNAMIC`, `STATIC` or `MANUAL` segment |
| `delete` | `{ action: "delete", confirmed: true }` | `subscribers.remove` | Admin, Owner | Any user-created `DYNAMIC`, `STATIC` or `MANUAL` segment |

- All four actions operate on the segment's stored members (`segment_members`) whatever their status, without recalculating rules first.
- All four run in one transaction through `SegmentMembershipService.calculation`, lock the publication first (`lockPublication` with `FOR NO KEY UPDATE`, matching imports and role changes), lock the segment (`FOR NO KEY UPDATE`), and check the action's permission inside the transaction before, under the publication lock, and after the work, so losing access while waiting rolls everything back and a demotion cannot slip in before commit.
- **`tag`:** matches an existing publication tag ignoring case and outer spaces (`publication_id, lower(btrim(name))`) or creates one with the trimmed name as typed (`1` to `80` characters, no NUL bytes). Tag creation uses `INSERT ... ON CONFLICT DO NOTHING` followed by `SELECT` in a separate statement so simultaneous requests creating the same tag both succeed with one tag row. Inserts `subscriber_tags` for members who do not already have it; `count` is newly tagged readers.
- **`untag`:** removes that tag from the segment's members and keeps the `tags` row itself. An unknown tag returns `{ count: 0 }` without creating it.
- **`unsubscribe`:** locks matching `ACTIVE` members with `FOR NO KEY UPDATE` (so newsletter sending and event ingestion do not wait unnecessarily) and sets `status = 'UNSUBSCRIBED'`, `unsubscribed_at = now()` and `updated_at = now()`. Every other status is untouched, and repeating the request returns `{ count: 0 }`.
- **`delete`:** after locking the publication and segment, snapshots and locks the member subscribers (`ORDER BY id FOR UPDATE`), records opt-outs in `do_not_send`, cancels the publication's open import previews (`subscriber_transfers` with `completed_at IS NULL` and operation `audience` or `suppression`, keeping completed receipts), deletes large child tables in set-based statements (`email_deliveries` first, then `set_config('app.skip_delivery_signals', 'on', true)` before `email_events` so the `delivery_signals` row trigger is skipped for those already-deleted deliveries during this transaction, then membership history, tags, welcome emails, legacy engagement rows and all segment memberships), and finally deletes the `subscribers` rows. The segment, tags and `email_sends` aggregate counters remain.

## Durable opt-out list (`do_not_send`)

Deleted readers whose status is not `ACTIVE` are recorded in `do_not_send (publication_id, email_hash, reason, created_at)` with primary key `(publication_id, email_hash)` and cascade delete on `publications`. No email address, name or subscriber ID is stored in the table.

- `email_hash` is computed inside PostgreSQL via one shared SQL helper (`emailHashSql` in `apps/api/src/subscribers/do-not-send.ts`) using built-in `sha256()` over the publication ID and lower-cased address. Including the publication ID keeps hashes isolated per publication, and avoiding `JWT_SECRET` ensures secret rotation never loses opt-outs.
- If an address is already listed when deleted again, a stored `UNSUBSCRIBED` entry may be upgraded to `BOUNCED`, `COMPLAINED` or `SUPPRESSED`, while `BOUNCED`, `COMPLAINED` and `SUPPRESSED` are never replaced by `UNSUBSCRIBED`.
- Permanent bounces and spam complaints on newsletters or welcome emails (`EmailEventsService`) also upgrade `UNSUBSCRIBED` readers to `BOUNCED` or `COMPLAINED` while keeping their original `unsubscribed_at` (leaving `BOUNCED`, `COMPLAINED` and `SUPPRESSED` unchanged), so a reader who unsubscribes and then marks an email as spam cannot reactivate via signup and records the stronger reason if deleted. A backfill migration (`20261224140000_backfill_unsubscribed_suppressions`) upgrades existing `UNSUBSCRIBED` readers who already have historical `COMPLAINED` or `BOUNCED` rows in `email_events` the same way.
- **Import previews (`mode: "audience"`):** both publication-wide and manual-segment previews check non-subscriber candidates against `do_not_send` in one batch query and report listed addresses as `blocked`. Rows already `excluded` by CSV rules stay `excluded`. `mode: "suppression"` is unchanged. Commits do not need a separate `do_not_send` check because a bulk delete cancels open previews under the publication lock.
- **Website signups (`addFromWebsite`):** runs in a transaction with a 35-second timeout (so waiting behind a running delete does not hit Prisma's 5-second default). It attempts the subscriber insert first; if not created, it locks the existing subscriber (`SELECT id, status ... FOR UPDATE`) before reading `do_not_send` (matching bulk delete's lock order to avoid deadlocks) and retries the insert once if a concurrent delete just finished. It then reads `do_not_send` (without `FOR UPDATE`) and applies the opt-out rules: someone listed as `UNSUBSCRIBED` becomes `ACTIVE` (updating the locked row by id or keeping the new subscriber and queueing a welcome email) and their `do_not_send` entry is removed; anyone listed as `BOUNCED`, `COMPLAINED` or `SUPPRESSED` stays off with no welcome email and the same response shape as an existing subscriber: no new subscriber is created, and an existing `UNSUBSCRIBED` row stays as it is.

## Newsletter sends during bulk actions

`NewslettersService.process` handles readers deleted or unsubscribed mid-send without aborting the send or emailing anyone twice:

- Batch claiming locks surviving `ACTIVE` subscribers (`ORDER BY id FOR KEY SHARE`) inside `INSERT INTO email_deliveries ... ON CONFLICT DO NOTHING RETURNING subscriber_id`, skipping readers deleted between loading and claiming.
- Immediately before each email, the worker checks that the reader still exists and is `ACTIVE`; otherwise it skips them and deletes their unsent claim so they are not counted as a recipient.
- Recording each delivery result (success or failure) uses a single SQL statement with a data-modifying CTE outside a Prisma transaction, updating `email_deliveries` (`RETURNING send_id`) and incrementing `email_sends.sent_count` or `failed_count` plus `updated_at` using `WHERE id = COALESCE((SELECT send_id FROM updated), send_id)` so PostgreSQL waits on `email_deliveries` before locking `email_sends` and still counts emails whose delivery row was deleted. Because no Prisma interactive transaction timeout applies to a single statement, waiting behind a long bulk delete does not abort the batch.
- Final `recipientCount` is `GREATEST(remaining deliveries, sent_count + failed_count)` so it never falls below `sentCount + failedCount`.
- `EmailEventsService.record` locks the `subscribers` row first (`FOR NO KEY UPDATE` when the event changes subscriber status, otherwise `FOR KEY SHARE`) and returns early if the reader is gone, before locking `email_deliveries FOR UPDATE` — matching bulk delete's lock order so concurrent deletes wait instead of deadlocking.

## Errors

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `validation_failed` | Unknown action, extra keys, missing or false `confirmed`, `tag` on `unsubscribe`/`delete`, or empty/too-long/NUL `tag` |
| 403 | `forbidden` | Caller lacks `subscribers.manage` (for `tag`/`untag`) or `subscribers.remove` (for `unsubscribe`/`delete`), including losing the role while waiting |
| 404 | `publication_not_found` | Publication is missing or deleted, or caller is not an active member |
| 404 | `segment_not_found` | Segment is missing, belongs to another publication, or is a protected `system_key` preset |
| 429 | `rate_limited` | Exceeded 20 bulk action requests per minute per user |
| 503 | `segment_busy` | Publication calculation slot or row lock timed out (3-second lock timeout); retry |
| 504 | `segment_timeout` | A statement exceeded the 20-second statement timeout or the transaction exceeded 30 seconds |

## Limits to know about

- All four actions share `SegmentMembershipService.calculation` limits: two concurrent calculations per process, one per publication, 3-second lock timeout, 20-second statement timeout and 30-second transaction timeout.
- Tag and status changes reach other dynamic segments at their next refresh. Deletions do not count as leaving in `monthlyChange`.
- A bounce or complaint that arrives after the reader was deleted, or an unsubscribe link clicked after it, cannot be added to the opt-out list, because the address is gone.
- Readers deleted while `ACTIVE` are not on the opt-out list, so they can be imported again.
- Someone deleted and then added again while the same newsletter is still being sent can get it twice when the send does not use segments, because they are a new subscriber. Sends that target segments use a fixed recipient list (`email_send_recipients`) captured at publish time and never email the new subscriber row.
- Recalculating a segment and a bulk action can collide when two API processes run at once, as during a deployment. One of them fails with `segment_busy` and changes nothing.
- A delete that would exceed the time limits fails with `segment_timeout` and changes nothing. On the measured dataset below (200,000 subscribers, 100,000-member segment, 1,200,000 deliveries, 500,000 events), `delete` finishes in ~9–13 s; a much larger segment has to be deleted in smaller parts.
- While a large delete runs (9 to 13 s for 100,000 readers), changing team members or roles in the same publication can fail and has to be repeated, because both take the publication lock. Publishing a post also takes the publication lock, with a 20-second lock timeout inside a 30-second transaction (returning `503 publish_busy` on contention) so it waits for a large delete to finish instead of failing.
- **Deployment:** this release includes three database migrations (`do_not_send` table, the updated `delivery_signals` trigger, and the backfill upgrading `UNSUBSCRIBED` readers with prior `COMPLAINED`/`BOUNCED` events). Between starting the new API and running `pnpm migrate`, all website signups fail, and import previews fail when they contain an address that isn't a subscriber yet. Do-not-send previews don't use the table.
- Form submissions keep what a visitor typed; they are not linked to subscribers.
- The SHA-256 hash hides addresses from casual reading, but someone with database access can test a known address against it.

## Measured

Local runs on PostgreSQL 17 (disposable container, separate throwaway database dropped afterwards) with 200,000 subscribers, a segment of 100,000 members, 1,200,000 `email_deliveries` (600,000 for the segment) and 500,000 `email_events` (300,000 for the segment). Actions were run sequentially through `SegmentsService.bulkAction` (`tag`, `untag`, `unsubscribe`, then `delete`, so all 100,000 deleted members were hashed and written to `do_not_send`). "Fresh" is immediately after loading without `ANALYZE`; "After ANALYZE" is after running `ANALYZE`.

| Action | Count | Fresh (no `ANALYZE`) | After `ANALYZE` |
| --- | --- | --- | --- |
| `tag` | 100,000 | 3.63 s | 2.71 s |
| `untag` | 100,000 | 0.10 s | 0.09 s |
| `unsubscribe` | 69,999 | 1.58 s | 1.47 s |
| `delete` | 100,000 | 13.20 s | 9.28 s |

Per-statement profile of `delete` on the same 100,000-member segment (600,000 deliveries, 300,000 events, 30,001 opt-outs):

- `DELETE FROM email_deliveries` (600,000 rows): 0.83 s fresh / 0.65 s analyzed
- `DELETE FROM email_events` (300,000 rows, `delivery_signals` trigger skipped via `app.skip_delivery_signals`): 0.26 s fresh / 0.26 s analyzed (down from 9.94 s / 7.74 s with the trigger running)
- `DELETE FROM subscribers` (100,000 rows): 9.85 s fresh / 6.29 s analyzed (dominated by PostgreSQL's 7 `ON DELETE CASCADE` foreign-key checks probing the already-emptied child tables)
- All remaining statements (`FOR UPDATE` snapshot, `do_not_send` upsert, open preview cleanup, `segment_members` and other child tables): 1.30 s fresh / 1.09 s analyzed combined.

Every statement stays well under the 20-second statement limit and the full transaction stays under the 30-second transaction limit.

## Reviewing it

- **Schema & migrations:** `apps/api/prisma/migrations/20261224120000_do_not_send/migration.sql`, `apps/api/prisma/migrations/20261224130000_skip_delivery_signals_on_bulk_delete/migration.sql`, `apps/api/prisma/migrations/20261224140000_backfill_unsubscribed_suppressions/migration.sql`, and `DoNotSend` in `apps/api/prisma/schema.prisma`.
- **Permissions:** `subscribers.remove` in `apps/api/src/access/permissions.ts`, `apps/api/src/access/permissions.spec.ts` and `docs/backend.md`.
- **Validation & endpoint:** `segmentBulkActionSchema` in `apps/api/src/segments/segments.schemas.ts`, `POST :segmentId/bulk` in `apps/api/src/segments/segments.controller.ts`, `SegmentsService.write` and `SegmentsService.bulkAction` (reusing `lockPublication` from `apps/api/src/members/members.service.ts`) in `apps/api/src/segments/segments.service.ts`.
- **Bulk SQL:** `runBulkAction` in `apps/api/src/segments/segment-bulk-actions.ts`.
- **Opt-out list:** `apps/api/src/subscribers/do-not-send.ts`, import preview check and commit comment in `apps/api/src/subscribers/subscriber-transfers.service.ts`, and `addFromWebsite` in `apps/api/src/subscribers/subscribers.service.ts`.
- **Sending & events:** `NewslettersService.process` in `apps/api/src/email/newsletters.service.ts` and `EmailEventsService.record` / `suppress` in `apps/api/src/email/email-events.service.ts`.
- **Tests:** unit tests in `apps/api/src/segments/segments.schemas.spec.ts` and `apps/api/src/access/permissions.spec.ts`; end-to-end tests in `apps/api/test/segment-bulk-actions.e2e-spec.ts` and `apps/api/test/roles.e2e-spec.ts`.
