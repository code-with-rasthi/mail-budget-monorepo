# Segment CSV transfers

How manual segments are filled from CSV files or pasted addresses, and how any segment's members are exported. The transfer routes and service are in `apps/api/src/subscribers`; the segment SQL queries and queue are in `apps/api/src/segments`. How segment membership is calculated is in [segment-membership.md](segment-membership.md), and how segment engagement is read is in [segment-analytics.md](segment-analytics.md).

## Behavior

Segment transfers reuse the existing `/v1/publications/:publicationId/subscriber-transfers` routes by adding optional `segmentId` (preview, commit, export) and `segmentColumns` (export) request fields. Apart from the optional `reason` on preview issues, response shapes, issue codes, stored `operation` values, origin checks, 30-minute preview expiry, 30-minute sign-in freshness and behavior without `segmentId` stay unchanged.

| Action | Route | Who | Targets |
| --- | --- | --- | --- |
| Preview / commit segment import | `POST /preview`, `POST /:previewId/commit` | Member, Admin, Owner | `MANUAL` segments (not protected presets) |
| Export segment members | `POST /export` | Admin, Owner | Any segment in the publication by ID |

### Manual segment imports

The frontend converts pasted email addresses into a one-column CSV with an `email` header before calling `POST /inspect`. Rows rejected by CSV validation keep their usual codes (`invalid`, `duplicate`, `conflict`, `excluded`, `review`). A row whose own status or suppression column blocks it stays `excluded` even if the subscriber is active in this publication.

| Reader state at preview | Preview result |
| --- | --- |
| Not a subscriber yet, on the publication's `do_not_send` list | `blocked` (rows already `excluded` stay `excluded`) |
| Not a subscriber yet (free / no tier) | Ready |
| Existing `ACTIVE`, not in this segment | Ready |
| Existing `ACTIVE`, already in this segment | `existing` |
| Existing with any other status | `blocked`, with `reason: "unsubscribed"` on the issue when the reader is `UNSUBSCRIBED` |
| Row marked `paid` or `premium`, existing `ACTIVE` subscriber | Same as any existing `ACTIVE` subscriber |
| Row marked `paid` or `premium`, not a subscriber yet | `excluded` (transfers never grant paid access) |

- Preview writes no subscribers, members or history. Its keyed fingerprint binds `segmentId` (while keeping non-segment fingerprints unchanged).
- Commit rechecks access, receipt, expiry, fingerprint and the locked segment's type, then creates the subscribers that were new at preview and inserts active members into `segment_members` with one `JOINED` row per new member in `segment_membership_changes` using a shared timestamp.
- Existing subscribers are never modified or reactivated, no welcome email is queued, and the segment's `version`, `calculatedAt` and `rules` stay unchanged.
- Approved rows that cannot be added at commit time (unsubscribed, deleted, or already added by another import) are reported as `changed`. Anyone who was already a subscriber at preview and is deleted afterwards is never created again: the receipt's `eligible_rows` stores rows of current subscribers as negative numbers, and a commit creates only the positive ones. Bulk deletion of segment members also cancels the publication's open import previews (uncompleted `subscriber_transfers` rows for `audience` and `suppression`) under the publication lock, so an address that was new at preview, subscribed afterwards and was then deleted cannot be recreated by an earlier preview either. See [Segment bulk actions](segment-bulk-actions.md).

## Export columns

Exports combine `segmentId` with the existing `audience` (`eligible` active free members, or `records` for every member regardless of status), `tier`, `q`, `ids` and `cursor` filters, up to 25,000 rows per file.

- `format: "beehiiv"` uses the existing three columns (`email`, `Name`, `Original Signup Date`) for eligible free members.
- `format: "generic"` with `segmentId` always uses segment column groups in fixed order regardless of request order (ignoring duplicates). Omitting `segmentColumns` defaults to `identity` + `subscription`.

| Group | Columns | Notes |
| --- | --- | --- |
| `identity` | `email,name` | Formula-like names are blanked; unsafe addresses are omitted and counted in `omitted` |
| `subscription` | `tier,status,subscribed_at` | `subscribedAt` as ISO-8601 UTC |
| `activity` | `opens_30d,clicks_30d` | Newsletters sent in the last 30 days opened/clicked, matching the `opens`/`clicks` rule fields (`windowDays: 30`). Blank when unknown, `0` when measured none |

An unsafe address is omitted and counted in `omitted` only when the exported file contains addresses (`beehiiv`, non-segment exports, or segment exports that include `identity`).

## Errors

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `validation_failed` | `segmentId` with `mode: "suppression"`, `segmentColumns` without `segmentId`, `segmentColumns` with `format: "beehiiv"`, or invalid UUID/column list |
| 400 | `invalid_segment_type` | Import target is `DYNAMIC` or `STATIC` (checked on preview and under lock on commit) |
| 403 | `forbidden` | Role cannot import or export, or lost access before commit/export |
| 403 | `transfer_sign_in_required` | Sign-in session is older than 30 minutes. The dialog links to `/login?again=1&next=…`, which shows the login form to someone already signed in and starts a new session |
| 404 | `publication_not_found` | Publication is missing or deleted, or caller is not an active member; also returned if the publication is deleted while preview, commit or export waits for its turn, or if membership is removed while a preview waits |
| 404 | `segment_not_found` | Segment is missing or in another publication (and for imports, protected presets with `systemKey`) |
| 404 | `transfer_not_found` | Preview doesn't exist, belongs to someone else or another publication, or expired and was cleaned up by a later preview |
| 409 | `preview_changed` | File, mapping or `segmentId` changed between preview and commit |
| 410 | `preview_expired` | Preview is older than 30 minutes (returns 404 `transfer_not_found` instead if a later preview already cleaned it up) |
| 422 | `free_only_export` | `audience: "eligible"` combined with `tier: "PAID"` |
| 429 | `rate_limited` | Publication limit reached (12 previews or 4 exports per minute) |
| 503 | `segment_busy` | Segment calculation queue or row lock timed out; retry |
| 504 | `segment_timeout` | A statement exceeded the 20-second timeout |

## Limits to know about

- Segment preview, commit and export run through `SegmentMembershipService.calculation`, sharing the per-process calculation limit (two across all publications, one per publication), the 3-second lock timeout and the 20-second statement timeout. Transfers without `segmentId` keep their own transaction.
- Per-publication database limits remain 12 import previews and 4 exports per minute, shared across publication-wide and segment transfers.
- Import limits stay 1 MiB and 10,000 data rows; export files stay capped at 25,000 rows with cursor continuation.
- A reader who unsubscribes while a commit is running may still be added to the segment. They stay unsubscribed, exactly as if they had unsubscribed just after the import.
- Later files of one export leave out readers who joined the segment after the first one, with one exception: a rule calculation that was already running when the first file was made and finished afterwards can still add readers to later files, because it sets `joined_at` when it starts. Imports can't do this: they share the publication lock with exports. Readers who leave in between are missing.
- `opens_30d` and `clicks_30d` are evaluated at the export's `asOf` cutoff and queried only when `activity` is requested.

## Measured

Local runs on PostgreSQL 17 with 100,000 subscribers and 1.2 million deliveries from the last 30 days. Times are for the whole request, and the publication's transfer lock is held for most of it. "Fresh" is right after the data was loaded, before PostgreSQL gathered statistics about it.

| Request | Fresh | Later |
| --- | --- | --- |
| Preview 10,000 rows | 0.3 to 0.4 s | 0.1 to 0.2 s |
| Commit 10,000 existing subscribers into a segment | 1.0 s | 0.6 s |
| Commit 10,000 new addresses into a segment | 2.6 s | 2.0 s |
| Commit 10,000 new addresses without a segment | 1.6 s | 1.6 s |
| Export 25,000 of 100,000 members, default columns | 0.2 s | 0.2 s |
| Export 25,000 of 100,000 members, all columns | 0.6 s | 0.5 s |

The fresh case is why the export turns nested loops off: with them, every segment export above hit the 20-second limit. The cost is small: exporting a one-member segment in a publication with 400,000 subscribers reads them all, which took about 0.07 s. No automated test covers turning nested loops off, because the plan depends on the database's statistics. Time it again after changing that query.

## Reviewing it

- **Validation and row parsing:** `apps/api/src/subscribers/subscriber-transfer-csv.ts` adds `segmentId`, `segmentColumns`, the three cross-field refinements (`safeExtend` for `commitSchema`), and `existingOnly` on paid candidates when `segmentId` is set.
- **SQL builders:** `addManualMembersQuery` in `apps/api/src/segments/segment-membership-query.ts` locks active subscribers (`ORDER BY id FOR KEY SHARE`), inserts `segment_members` `ON CONFLICT DO NOTHING`, writes `JOINED` history only for inserted rows, and returns their emails. `recentActivityQuery` in `apps/api/src/segments/segment-analytics-query.ts` reuses `metric()` and `activityQuery()` from `segment-activity.ts` in one set-based query per file.
- **Orchestration and locks:** `apps/api/src/subscribers/subscriber-transfers.service.ts` runs segment transfers through `SegmentMembershipService.calculation` (exported from `SegmentsModule` and imported in `SubscribersModule`), locks the publication (`FOR NO KEY UPDATE`), rechecks the role (and on commit and export the recent sign-in), validates the preview, and on commit locks the segment with `SegmentMembershipService.lock`.
- **Tests:** unit tests in `apps/api/src/subscribers/subscriber-transfer-csv.spec.ts` and end-to-end tests in `apps/api/test/segment-transfers.e2e-spec.ts`.
