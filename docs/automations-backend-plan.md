# Publinn automations • Backend implementation plan

**Implementation handoff** · Baseline `develop` at `878d893` · [Figma automation board](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=1100-59454)

Build the publication-scoped API, PostgreSQL persistence, background processing and reporting for the design. Changes belong in `apps/api`, its tests and API documentation. Consume the existing renderer contract unchanged. No frontend, client types, navigation, browser components, shared package changes, infrastructure work or deployment. Do not email real people during development.

**Start here.** Read §§1–2 for scope, then implement the milestones in §10 in order. The first end-to-end proof is one new website signup → one welcome enrollment → one test-transport delivery → a correctly attributed open. Run this behind disabled production dispatch. Sections 3–9 specify the full release. Use the current checkout as the authority for code names. The proposed routes and records do not exist yet.

**Review status.** One independent GPT-6.3 Astra review at high reasoning effort completed against the repository and observed Figma behavior. The final plan includes the five corrections on welcome cutover, wait evidence, consent changes, form identity and comparison windows. This is a design review. No application behavior has been implemented or verified by it.

**Confirmed by the owner**

- “Stop emailing them” ends only the current enrollment. Keep the subscription, other automations and regular newsletters unchanged. Never call unsubscribe or modify suppression for that step.
- Omit “Tell another app” from release one, including API capabilities, schema variants, credentials and outbound calls. Reject unsupported nodes. No silent skip.

## 1. Scope and acceptance map

The linked heading sits on the Dashboard page. The following adjacent sections define the contract. The mock counts, names and dates are examples. Compute everything per publication.

| Design evidence | Required backend behavior | Release check |
|---|---|---|
| [Automations List](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=1100-61454) | Empty list, summary, per-automation results, reader counts, rename, copy, off, delete and undo | A copy has its own content and no history. Draft metrics are unavailable. |
| [Make an Automation](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=1100-66431) | Six goals or blank draft, one starting event, optional segment, re-entry, editable emails, waits, two-way checks, tag and end | Save incomplete work safely. Removing email 2 from days 0/2/5 leaves days 0/5. |
| [Write the Emails and Turn On](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=1100-69407) | Copy prior email or starter, test a sequence, validate, estimate, choose recent readers, resolve existing welcome, activate, retry | Missing subject points to the exact step. Retrying after a lost response never repeats enrollment. |
| [Results and Changes](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=1100-72363) | Results, Steps, Readers inside, manual addition, send next, take out, live changes, switch off, replace missing form | Preserve past deliveries and results. Distinguish enrollment from delivery. |
| [Automations Parts](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=1122-79092) | Choice values, action scopes, counts and undo operations | Exercise all six prototype flows in §10. |

Treat the Publinn design as the release boundary. No multiple simultaneous triggers, random cohorts, multi-way splits, cooldown settings, general rule builder, A/B tests, upgrade attribution or separate beehiiv journey charts. Keep execution history for debugging and future reports.

### Starter definitions

Ship versioned, API-owned fixture factories using validated newsletter documents and publication branding. Create private draft copies with stable step IDs. Never emit a job when listing, copying or creating one. Include real editable starter copy, subject and preheader. Resolve publication links from safe existing resources or require configuration at preflight. Never send placeholder offers, broken calls to action or fake gifts.

| Goal | Start | Default path |
|---|---|---|
| Welcome new readers | Actual new website signup | Email 1 immediately → wait 2 days → email 2 → wait 3 days → email 3 |
| Thank new paid readers | Starts paying, any or selected plan | One immediate email |
| Win back quiet readers | No recorded opens for 30 days | Email 1 → wait 7 days → opened email 1? Yes ends. No sends email 2 then ends only this enrollment. |
| Turn free readers into paid | Free reader reaches five distinct email opens | Email 1 → wait 4 days → email 2. Require free tier again before each promotion. |
| Send a free gift | Selected live form submitted | One email with publisher-configured gift link |
| Celebrate one year | First signup anniversary | One email on that local date |

The free-reader threshold is present in the goal cards but absent from the nine scratch triggers. Support it as a starter-specific trigger with explicit saved configuration. A blank draft can start without any actions. Use ONCE by default. Require an explicit choice to enable repeated entry.

## 2. Reuse these repository components

Paths below are relative to `apps/api/src` unless specified.

- Follow `segments/segments.controller.ts`, `access/permissions.ts`, `common/pagination.ts`, `common/errors.ts` and `setup.ts`. Use Nest ESM imports ending in `.js`, Zod strict inputs, membership-derived publication scope and Vitest. Keep the 2 MB general JSON limit. Store and edit one email document per request.
- Add `automations/` with controllers, validation, lifecycle, enrollment, scheduler, reports and workers. Register with `app.module.ts`. Use transaction helpers with an explicit Prisma transaction for source writes. Keep dependencies one-way. `EmailModule` already imports `SubscribersModule`. Avoid a cycle by keeping enqueue helpers independent and exposing a narrow mail facade from `EmailModule`. Reuse the existing pacer and transport singleton.
- Reuse `templates/template-design.ts` (`designSchema`, `saveProblems`), `documents/post-documents.ts`, `documents/safe-url.ts`, and the welcome design validation in `publications/publications.schemas.ts`. Use `NewsletterRenderer.renderWelcome` with a standalone compatible design, subject, body, publication, baseUrl and existing placeholders. Verify parity by contract test. Do not create a post or write to the publication’s welcome design.
- `email/welcome-emails.service.ts` provides the durable claim, pacing and ambiguous-response pattern. Reuse `SenderDomainsService.senderFor`, `SubscriberMailer`, `certainlyNotSent`, `SendPacer`, `PublinnPlansService.emailsPaused` and the existing unsubscribe headers. Keep the same mail modes.
- Reuse the **single** `email/email-events.service.ts` SES/SNS/SQS consumer. `EmailDelivery` has key (sendId, subscriberId) and `EmailEvent.sendId` requires a newsletter. These cannot represent repeated journeys without inventing campaign sends. Add a separate automation delivery projection and click detail. Share normalization, suppression and deduplication code. Do not duplicate newsletter events, add another queue, change newsletter analytics or use the legacy ignored engagement tables.
- Reuse segment membership, existing tags and existing payment state. Keep PostgreSQL and the installed Nest scheduler. No new library, framework or shared structure without lead approval.

## 3. Proposed persistence

Use additive Prisma migrations in working slices. All business records include `publicationId`. Use UUIDs, UTC timestamptz, explicit indexes and composite publication-aware FKs for tenant-owned references, adding matching unique keys where needed. Validate JSON references inside the same publication. Tie versions, runs and deliveries to their own parent automation as well. No cross-publication lookup by a client-provided ID alone.

| Record | Fields, constraints and purpose |
|---|---|
| Automation | id, name, state DRAFT/ON/OFF, revision, draftGraph JSON, liveVersionId, firstActivatedAt, lastActivatedAt, offReason, drain mode, deletedAt, actor IDs and timestamps. Index publication + deletedAt + updatedAt + id. Draft edits on an ON automation leave its live pointer intact. |
| AutomationVersion | Immutable version number, schemaVersion, graph, email revision references, activation metadata. Unique automation + number. Retain old versions referenced by runs. Index live trigger type and resource ID using typed columns or a maintained binding table. |
| AutomationEmailRevision | Immutable automation + stable step ID + revision, design, subject/preheader derived from document root props, sender identity selection, safe thumbnail metadata, source provenance. Draft and live graphs reference IDs. Copy detached content, never live references to editable templates. |
| AutomationSignal and targets | Source kind, eventKey, subscriberId, occurredAt, minimal typed context, target automation/version, status, availableAt, lease and attempts. Unique publication + source event key + automation. Store only matched targets or use a compact outbox plus versioned matching. Index due work. |
| AutomationEnrollment | automationId, versionId, subscriberId, eventKey, entry kind, enteredAt, currentStepId, nextRunAt, status, endedAt, reason, revision, leaseToken, leasedUntil. Unique automation + subscriber + eventKey. Partial unique index for one running enrollment per pair under the proposed repeat policy. Index running due time + id and publication + automation + status + enteredAt + id. |
| AutomationStepExecution | enrollmentId, stepId, resolvedVersion/emailRevision, start/end, decision, dueAt, state, failure code, attempts. Unique enrollment + stepId for an acyclic graph. Persist branch outcome and scheduling decisions. |
| AutomationDelivery and AutomationClick | One delivery per execution. State, actual content revision, unique nullable provider messageId, claimedAt, acceptedAt, deliveredAt, first/last open, clickedAt, bounce/complaint times, tracking eligibility and incomplete flags. Unique delivery + normalized eligible URL key for link checks. Index automation + step + acceptedAt and subscriber + acceptedAt. |
| AutomationCommand and batch members | Idempotency key, actor, operation, request fingerprint, revision, result reference, status, expiry and undo metadata. Unique publication + actor + operation + key. For manual batches/backfill use a frozen set of subscriber IDs unique per batch with processing status. |
| AutomationTestRun and test jobs | Requester, immutable draft snapshot, explicitly supplied recipients, timing, due jobs, outcomes and expiry. No live enrollment or subscriber mutation. Separate from production delivery matching. |

Also persist the following correctness boundaries.

- **Activation.** Keep a monotonically increasing activation generation, its opened/closed times, pinned version, draining/canceled flag and trigger bindings. Capture generation on signals, batches and runs. A live save switches the binding for future events without canceling past runs. STOP fences all older open or draining generations, even after a fast reactivation. Keep per-step content overrides keyed by automation, compatible base version and stable step ID with effective revision.
- **Consent.** Add `Subscriber.automationConsentEpoch` with default 0. Increment on every transition away from ACTIVE including raw SQL updates, via an additive database trigger so bulk unsubscribe, suppression imports and bounce handlers cannot bypass it. Backfill never derives consent from the original signup timestamp. Capture the epoch on signals, confirmation proofs, frozen batch members and enrollments. At every admission, resumed wait and send gate require both ACTIVE and an equal epoch. A mismatch permanently invalidates that item. Reconcile invalidated work promptly and exclude it from active counts and the overlap check. A later opt-in cannot revive it. `SubscribersService.addFromWebsite` deliberately preserves subscribedAt on reactivation.
- **Wait evidence.** Persist `AutomationObservation` for relevant automation opens and clicks, linked to a delivery with kind, occurredAt, receivedAt and optional normalized link key. Index (deliveryId, kind, occurredAt). Deduplicate identical observations, but retain repeat occurrences at different times for branch windows. Use existence queries, never raw event totals, for unique metrics. Limit retention to the last unresolved check that could reference each observation. Do not replicate newsletter events.
- **Time-based scans.** Persist a per-trigger watermark and last occurrence key. Reserve a fresh key on an actual episode or anniversary, not on each scan.

Add a nullable validated IANA timezone to Subscriber only if implementing reader-zone storage. The existing schema has `Publication.timezone` and no subscriber zone. Return fallback information honestly.

Make all reader-linked rows safe for both individual and bulk subscriber deletion. Cascade or clear dependent rows, including pending signals, membership snapshots, click detail and command data. Extend `segments/segment-bulk-actions.ts` for set-based cleanup, index every FK touched there, and preserve existing suppression logic. Retain only anonymized totals if required. Never store raw form contents, plaintext email lists or personalized HTML in audit logs.

## 4. Workflow contract

Use a versioned discriminated union. The following is an illustrative draft graph. Symbolic IDs stand for validated stable IDs.

```json
{
  "schemaVersion": 1,
  "trigger": { "type": "QUIET", "days": 30 },
  "audience": { "type": "EVERYONE" },
  "reEntry": "ONCE",
  "first": "e1",
  "steps": [
    { "id": "e1", "type": "EMAIL", "emailRevisionId": "r1", "next": "w1" },
    { "id": "w1", "type": "WAIT", "amount": 7, "unit": "DAY", "next": "b1" },
    { "id": "b1", "type": "CHECK", "rule": { "type": "OPENED", "emailStepId": "e1" }, "yes": null, "no": "e2" },
    { "id": "e2", "type": "EMAIL", "emailRevisionId": "r2", "next": "end" },
    { "id": "end", "type": "END" }
  ]
}
```

- Audience is EVERYONE or SEGMENT with a segmentId. Re-entry is ONCE or EVERY_TIME. One trigger. Node types are EMAIL, WAIT, CHECK, ADD_TAG and END. A null successor completes a path, including an intentionally empty yes/no path. ADD_TAG upserts `SubscriberTag` once in the transition transaction. END completes normally. EXITED is for a run that can no longer proceed, REMOVED for deliberate cancellation and FAILED for operational failure.
- CHECK accepts OPENED on an earlier email, CLICKED on any or a selected link of an earlier email, PAID, or IN_SEGMENT. Validate the referenced email occurs on every incoming path. For an engagement check following a wait, bind its waitStepId explicitly or derive the single immediately preceding wait. Require it to follow the referenced email. Persist the actual start and scheduled end once. Match only this enrollment’s referenced delivery with an observation in `[waitStartedAt, waitDueAt)`, regardless of when the worker wakes up. For a check without a wait, use the interval from acceptance through first evaluation. Resolve from observations committed when the decision is made, and persist that decision once. First/last open fields alone cannot distinguish an in-window open between two out-of-window ones. Read tier and latest committed membership at the step. Missing data or unavailable tracking must not silently select “no”. Hold with a reason, alert and allow resolution. Late events update reports without replaying a branch.
- Save structurally safe but incomplete drafts. Publish only a connected, finite, acyclic graph with unique IDs, defined successors, valid dependencies, usable actions, addressable emails and bounded size. Proposed limits are 100 nodes and 10 nested checks. Check tenant ownership of all segments, forms, tags, assets, senders, plans and source documents. Reject unsafe links even in drafts.
- Save subject and preview text in canonical document fields. Updating just these fields creates a new revision. Copy “My emails” from the sent PostVersion and captured layout/template. If it cannot be reconstructed, return `source_unavailable` rather than copying a newer post. Provide the three standalone starters Warm welcome, Best stories and One easy question. Validate all starter documents against the real renderer. Never return raw SES HTML as an editable document.
- Derive email ordinal, preview and scheduled offsets from the graph. Removing the middle email preserves both waits, displaying five days for the simple 2 + 3 example. Keep sequential waits when weekend/zone rules prevent merging. Require explicit repair of dangling checks. Save by expected revision, never by list position.

## 5. API to implement

Base `/v1/publications/:publicationId/automations`. Below, `A` means `/:automationId`. All paths relative to base. Preserve `@CurrentMembership()`, `@RequirePermission(...)`, UUID params, strict Zod and `apiError(status,code,message,fieldErrors,details)`. Proposed permissions use existing keys, which currently allow Owner, Admin and Member, excluding Contributor.

- **M** = `publication.update` for managing workflows. For live sending commands also enforce `posts.publish` in service. **R** = `analytics.read`. **S** = `subscribers.manage`. Protect additional operations using service-side `hasPermission` checks where necessary. Do not rely on stacking decorators that overwrite the same metadata. Respect `forms.read`, `plans.manage` for restricted lookup details and payment availability. Keep reader payment amounts and account credentials out of automation payloads. Document each permission in `test/roles.e2e-spec.ts`.
- New paginated automation responses use `{items,nextCursor}`, limit 1–100, default 50, stable order with ID tie-break. Dates use UTC ISO 8601. Use revision checks for edits and state transitions. Use `Idempotency-Key` for creations, tests, activation, live changes, copy, batches, send-next, removal, off, delete, repair and undo. Replay the stored result only for identical authorized requests. Return 409 on mismatched reuse. Persist the result with the mutation. Do not cache reader payloads in command logs.
- Short operations return the current representation and revision. Queued work returns 202 with operation ID. Reject stale commands with 409, inaccessible resources with 404 inside an authorized publication, unauthorized roles with 403, malformed input with 400, unusable workflows with 422 and throttled requests with 429. Keep messages plain English. Include stepId and field paths for correctable issues.

| Method and path | Access | Input → output |
|---|---|---|
| GET / | R | Paginated list + publication summary in §9. Include draft, on, off, needs-attention and draining indicators. |
| GET /catalog | M | Six goal descriptions, trigger options, supported rules, defaults and capability flags. No writes. |
| GET /options | M | kind + search + cursor for forms with month submissions, plans, tags, segments with counts, sent emails, starters and tracked links. Delegate existing queries where possible. Reuse the existing S-protected subscriber list with q, limit and offset for name/email search. See [subscriber list pagination](backend.md#subscriber-list). |
| POST / | M | name and optional starterKey → unsent draft with copied steps and email revisions. |
| GET A | M | Name, state, revisions, editable graph, live version summary, schedule, counts, attention reason and allowed commands. Distinguish unpublished changes. |
| PATCH A | M | expectedRevision + name → rename without republishing. |
| PUT A/draft | M | expectedRevision + graph → new revision, derived schedule and validation issues. |
| GET and PUT A/emails/:stepId | M | Load or save one design or subject/preview update with expectedRevision. Return immutable emailRevisionId and new parent revision. |
| POST A/emails/:stepId/copy | M | expectedRevision + source type/id → private editable revision, leaving original intact. |
| POST A/copy | M | expectedRevision → independent OFF copy if previously published, otherwise draft. No runs, counters, recipients or scheduled tests. |
| POST A/tests | M | expectedRevision, explicit to[], timing NOW or REAL_WAITS → test run ID, message count and estimated last send. |
| GET A/tests/:runId | M | Requester's test progress, due times and sanitized failures. |
| POST A/preflight | M | expectedRevision + intent → checks, affected readers, estimate, recent eligibility, welcome conflict, version-bound expiring confirmation ID. No sends. |
| POST A/activate | M | expectedRevision, confirmationId, audience FUTURE or INCLUDE_LAST_30_DAYS, welcomePolicy REPLACE or BOTH when required → live version and optional batch ID. |
| POST A/changes | M | expectedRevision, confirmationId, scope NEW_ONLY or UNSENT_AND_NEW → published revision, impacted count and undo token. |
| POST A/turn-off | M | expectedRevision + FINISH or STOP → off, count, estimated last due date and undo token. |
| DELETE A / POST A/undo | M | Delete using expected revision (If-Match). Undo with operation token and expected revision, scoped to actor, publication and automation. |
| POST A/repair-form | M | expectedRevision, replacement formId and valid field mapping → validate and reactivate for future events atomically. |
| GET A/results | R | Lifetime summary, monthly change, newsletter comparison, per-email delivery/open/click detail and weakest comparable step. |
| GET A/readers | S | Active enrollments only, search, paging, reader ID/name/email, signup, enteredAt, next step/time, opened and delivered totals, permitted actions. |
| POST A/readers/preview | S | One subscriberId or one segmentId → eligible, skipped by reason and expiring selection ID. |
| POST A/readers | S + publish | Confirm selection + revision → durable batch. Start at the first step today. |
| POST A/readers/:enrollmentId/send-next | S + publish | expectedEnrollmentRevision + expectedStepId → advance eligible next email to now once. |
| DELETE A/readers/:enrollmentId | S | Expected enrollment revision → take out of this flow only. |
| GET A/operations/:operationId | M or S per operation | Requester-scoped progress, processed, enrolled, skipped by reason and failure summary. Enforce original operation permission. |

**Example request sequence.** After saving a draft at revision 12, call `POST A/preflight` with `{"expectedRevision":12,"intent":"ACTIVATE"}`. A correctable preview returns HTTP 200 with `ready:false`, issues and no usable confirmation. A mutating request that bypasses a failed check gets 422. For a ready signup draft with a welcome conflict the follow-up command is:

```json
{
  "expectedRevision": 12,
  "confirmationId": "00000000-0000-4000-8000-000000000001",
  "audience": "FUTURE",
  "welcomePolicy": "REPLACE"
}
```

Use a fresh command key per intended operation. If the client times out, replay with the original key before requiring a new preflight. Check authorization first, then committed command identity before revision or expiry checks so replay after a successful commit can return its own result. A changed revision without a matching committed command returns 409 `version_conflict`. A changed eligibility snapshot returns 409 `preflight_stale`.

### Preflight and activation transaction

1. Validate graph, references, subject, meaningful body, preview text, valid sender, unsubscribe widget, plan, tracking availability, mailing requirements and rendered emails. Return `{ready,issues:[{code,stepId,path,message}],emailCount,linkChecks,estimatedMonthly,eligibleRecent,alreadyWelcomed,conflicts,confirmationId,expiresAt}`. A missing subject is `subject_required`, never a fallback title. Preview text required is a proposed default. Rendering failure leaves the draft intact.
2. Count and validate actual links including blank buttons. Separate syntax, internal resource validity, reachability and unknown results. Never fetch arbitrary author URLs in an API request. For the design’s “links work” check, use an approved isolated public-only verifier with bounded redirects and timeouts, no credentials, no tracking/unsubscribe or action links. Without one report external reachability as unverified, never as success. Reject known broken or unsafe destinations. Make this integration boundary explicit in API docs.
3. Bind the confirmation to publication, actor, graph revision, live version, welcome setting/revision, selected audience snapshot, check time and expiry. Expensive rendering and validation happen outside the commit. Recheck mutable dependencies and version under lock. Stale choices require fresh preflight. The estimated monthly signups use recent eligible signup history, distinct from the exact 30-day selection. Do not fabricate estimates when history is unavailable.
4. For a signup automation with the old welcome enabled, require a choice. REPLACE uses shared transaction-aware logic from `publications/publications.service.ts` to turn off the old setting, invalidate stale edits, cancel queued welcomes and retain its content. BOTH keeps it enabled. Surface other active signup automations separately. Serialize with `SubscribersService.addFromWebsite` so a signup gets one coherent decision. Warn about already accepted or in-flight emails. Do not automatically turn the old setting back on later.
5. Atomically publish the immutable version, register the active trigger, record the command and enqueue any confirmed recent-reader work. No external call in the transaction. Use a single cutover instant and an explicit enrollment fence between recent selection and new events. Restrict recent enrollment to the welcome/signup flow by default.

   **Cutover invariant.** Use a dedicated per-publication registry lock, held shared from before signup routing or the legacy worker’s final QUEUED → SENDING claim and exclusive for activation or welcome settings changes. Do not keep the lock during SES I/O. Coordinate both legacy welcome setting write paths. At cutover, recheck legacy rows under the lock. Under REPLACE exclude SENT, SENDING and any FAILED row whose outcome is uncertain (conservatively all FAILED if ambiguous). Cancel only still-queued legacy rows and account for them explicitly. Never infer acceptance from the absence of a message ID.

   For INCLUDE_LAST_30_DAYS use a fixed preview cutoff and lookback start. Compare the exact eligible IDs/epochs and queued legacy replacements against the preview up to the cutover. If a signup in the gap, delivery, opt-out or change would alter the confirmed set, return `preflight_stale` with updated counts and commit nothing. Under FUTURE only events serialized after cutover enter. Prior signups stay outside the new workflow. Explicitly preview how many queued legacy welcomes REPLACE would cancel even without backfill, and reject a changed cancellation set. Do not quietly move those people into the new series. Never silently backfill on resume. When a connection dies after commit, the same key returns the original operation, including original version and batch.

## 6. How readers enter

Capture small durable signals in the same transaction as each accepted domain change. For high-volume sources insert targets set-wise, bound and index matching. Compare against the version active at the event boundary. Use the registry lock from §5. Acquire it before the source subscriber or delivery rows when both are required. Preserve the repository’s existing publication → segment → subscriber ordering. For paths that already hold incompatible locks, persist a transaction-local outbox record and match via versioned activation intervals instead of inverting the lock order. Do not fan out mail inside signup, Stripe, SQS or segment transactions. If asynchronous matching is used, retain immutable active intervals and membership evidence to avoid enrolling old events into a new version.

| Trigger | Source and deduplication rule |
|---|---|
| SIGNUP | `subscribers/subscribers.service.ts` new, eligible website insert only. Existing address, opt-in restoration, imports, admin creates and suppressed attempts do not fire. Key by subscriber creation. |
| FORM_SUBMITTED | `forms/forms.service.ts` after a real validated insert, key by submission ID. Skip traps, duplicate retries and closed forms. Ordinary submissions have no subscriberId. Require a configured email field from the correct form version and an existing active subscriber in the same publication. Never subscribe, reactivate or disclose membership via the public response. See identity safeguard below. |
| SEGMENT_JOINED | Consume real JOINED deltas from `segments/segment-membership-query.ts` including manual additions and refreshes. Key by change ID. Never replay initial historical members. Exclude initialization/backfill unless explicitly requested. Dynamic refresh is usually daily. |
| LINK_CLICKED | Use accepted eligible tracked clicks, any or selected link, with optional send/post scope. Dedupe per delivery and link. Ignore system links, tests and unidentifiable visitors. Prevent self-trigger loops and cap causal chains. A mailed post has identity via the delivery. A standalone website click needs an authenticated or signed reader event source before it can qualify. |
| QUIET | Daily scan for active readers with no observed opens for N days, default 30. Require a full observable period and at least one trackable delivery. Key once per inactivity episode, reset on genuine open. Never treat tracking outages as silence. |
| SPECIAL_DATE | First signup anniversary initially. Use local calendar date, clamp Feb 29 to Feb 28 in non-leap years. Key by subscriber, occasion and local date. Expose only supported date sources. |
| STARTS_PAYING / STOPS_PAYING | `payments/reader-subscriptions.service.ts` after stale-update protection. Compare before and after using `tierFor` across subscriptions, or selected-plan entitlement. Includes trials and past due under current rules. Scheduled cancellation does not end access. Key by distinct saved transition. |
| PAYMENT_PROBLEM | `payments/reader-payments.service.ts` after a validated fresh invoice sync. Trigger once per invoice using the failed-card criteria from `payments/payment-reports.ts` (subscription PAST_DUE, invoice OPEN, attemptCount > 0). Reconcile on both invoice and subscription updates so arrival order cannot lose the transition. Do not fire on every webhook or on a new open invoice with zero attempts. Recheck unresolved state before a reminder. |
| FREE_OPEN_THRESHOLD | Track first opens of distinct eligible deliveries, not repeated opens, reaching five while free. Use existing newsletter projections plus automation deliveries under the proposed scope. Key by subscriber and threshold crossing, never send retroactively for historical activity. |

**Form identity contract (proposed, required before enabling the ordinary form trigger).** Public form text can contain someone else’s address. `FormsService.submit` stores a field map without a trusted subscriber ID. A match alone cannot enroll anyone. Keep public submission and inbox behavior unchanged, including trap handling. The existing onboarding flow is separate.

1. Require a versioned form binding with a designated email field and an explicit affirmative request to verify the email for this automation, using a dedicated checkbox in the versioned definition (`forms/form-rules.ts` supports boolean checkbox values, require literal true). Validate the field IDs and types against the live definition. Do not infer intent from submitting a contact form. If no supported opt-in or trusted identity exists return `form_identity_unavailable` at preflight. Keep the ordinary gift starter editable but inactive until resolved.
2. For an explicit request by a matching active, unsuppressed reader, atomically enqueue **one verification notice** with a short-lived single-use proof bound to publication, submission, subscriber, consent epoch, form version and automation generation. Generate the token at dispatch, store only its digest, expire after 30 minutes, throttle by publication, address and IP, dedupe by submission, and use the existing mail transport in a dedicated verification job. No form answers or marketing in that message. Return identical public responses whether matched or not. Never create or reactivate readers.
3. Proposed public API outside the membership routes: `POST /v1/public/automation-confirmations` with a Zod-validated proof in the body. Use `@Public()`, no-store and existing throttle conventions. Validate purpose, expiry and binding, recheck eligibility and live trigger, then consume the proof and create the unique signal transactionally. No analytics, subscriber details or tokens in logs. Never consume a proof on a GET from a link scanner. The backend supplies the proof in the verification notice and accepts it only on an explicit confirmation. Availability of a confirmation client is an external dependency. No confirmation screen is part of this backend task. If product approval for this additional notice is absent, gate this path and support only a proven reader binding. For the repair test use a verified submission fixture and prove that an unverified submission never sends the gift.
4. When a form is removed or replaced, invalidate outstanding proofs. A trusted source may skip the notice only when a server-validated proof already binds that exact reader and submission. Reject raw client subscriber IDs.

**Eligibility.** At entry require active publication, valid event, ACTIVE subscriber, no do-not-send record, matching optional segment and valid re-entry. Serialize per automation/subscriber pair. ONCE consults historical admissions across versions. Proposed EVERY_TIME accepts each new qualifying occurrence after the previous run ends, skipping overlaps. Deduplicate retries regardless of policy. An event that fails admission creates no active enrollment. Eligibility for new-reader segments uses committed membership as of entry. Document stale dynamic membership and signup timing limitations. Never block signup on a full segment recomputation.

**Manual and backfill.** Preview exact same-publication IDs using a consistent snapshot, filter active status, suppression, audience and duplicate history, store only IDs with an expiry. Manual entry bypasses the starting event only. Skip previously enrolled readers even under EVERY_TIME for explicit bulk additions. Recheck eligibility before processing and report drift. Refuse new manual entries while off. For recent signup backfill show already-welcomed counts and exclude prior legacy sends by default under REPLACE. Enqueue in chunks, resume after crashes, never grow the set after confirmation. A 320-person segment with 48 prior recipients and no other exclusions adds exactly 272.

## 7. Durable execution and lifecycle

### Admission and claim rules

- Use a short transaction to lock the subscriber, recheck epoch and status, settle stale consent-invalid runs, enforce re-entry and insert the enrollment. Serialize the ONCE history check and insertion on the same lock. A redelivered source key is a no-op even if the prior run already finished. Count terminal states exactly once.
- Signals awaiting admission when admission closes are skipped. FINISH applies only to readers already inside. A queued admission batch checks the same generation before each chunk and reports skips after closure. Pause and undo must never reissue accepted sends.
- Do not suppress an observed newsletter click just because the automation enrollment itself is disabled. Source ingestion, automation routing and automated delivery are independent. When automation dispatch is disabled, continue ingesting feedback for mail already sent.

### Worker

1. Use bounded Nest interval workers for signal/batch admission, due enrollments, tests and time-based scans. Implement a callable pass with injected time. Disable background ticks in test mode. Claim due work with PostgreSQL `FOR UPDATE SKIP LOCKED`, lease token and expiry, ordered by dueAt and ID. Commit before any external work. Fencing updates must match claim, expected revision, current step and status. Reclaim expired pre-send work. Limit concurrency and share the database pool and pacer with newsletters. Use per-publication fairness and graceful shutdown.
2. Atomically record step outcome and update the cursor. Store waits once as UTC instants. Compute hours by elapsed time and days/weeks by calendar arithmetic. Support custom positive intervals, optional local send time, use-reader-zone, skip weekends. Fall back to publication zone then UTC, never infer from country. For nonexistent local times move forward to a valid time and for repeated times choose the first valid occurrence. Move weekend targets to Monday at the same clock time. Reuse the same pure scheduling function for preview, test and execution. Daily scans use persisted watermarks, chunked catch-up and per-occurrence keys.
3. Before each irreversible action, recheck enrollment, activation generation, tenant, current subscription, do-not-send, plan hold, live changes, step-specific rules and sender. Implement prompt cancellation for unsubscribe, bulk suppression, deletion, hard bounce and complaint in addition to the final check. An unsubscribe followed by resubscribe must not resurrect canceled work. Hold temporary plan pauses with bounded rechecks and an explicit expiry policy. Do not drop all long waits using the welcome worker’s three-day age test.
4. Resolve actual email revision. Render and pace outside locks. Atomically gate QUEUED → SENDING immediately before transport, rechecking claim, eligibility and revision. If the content changed during rendering, discard and rerender. Use `SubscriberMailer.send(...,{retry:false})`. On acceptance save provider ID, acceptedAt and next cursor together. Only retry confirmed non-acceptance with bounded backoff. A timeout or crash after handoff may have sent mail. Record UNKNOWN, stop advancement and report for investigation. Never automatically retry ambiguous sends. A committed send cannot be recalled.
5. Route provider events by message ID through the existing consumer. Preserve newsletter, welcome and form paths. Share event normalization, first/last open timestamps, eligible-link filtering, unique click per link and hard suppression behavior. Serialize one delivery’s updates in subscriber-before-delivery lock order. Respect send-time and current tracking preferences plus interruptions when preferences change. Add a separate migration for automation tracking interruptions alongside the newsletter behavior in `20261223140000_segment_observations` (do not edit that migration). Ineligible events cannot feed trigger thresholds or checks. Record repeat observations before unique-counter short circuits. Never emit a trigger for the same delivery/link twice. Record receipt and occurrence times. Buffer a bounded, minimal unmatched provider event for early-arrival races, retry matching with expiry, and acknowledge only after durable handling. Do not log raw provider payloads. Test duplicate, concurrent and out-of-order events. Distinguish sent, delivered and opened.
6. Test sends reuse `email/email.schemas.ts` and extracted validation, quota and test transport from `NewslettersService.sendTests`. Up to five distinct explicit addresses including the requester when selected. Apply suppression, membership, quota and pacing per actual scheduled email, including delayed attempts. Enforce posts.publish for other-address tests. Preflight the planned volume and recheck quotas at dispatch, so a sequence cannot bypass existing per-address limits. Freeze the selected revision, prefix test subjects, use inert unsubscribe links and isolate test activity. NOW skips waits. REAL_WAITS uses the schedule. For branches send each authored email once in deterministic path order with its own path timing. Do not run tags, reader mutations or real triggers. No sample sends, live counters or tracking automation from tests.

### Changes while running

| Command | Required transition |
|---|---|
| Save draft / rename | Increment revision by compare-and-swap. Leave active version unchanged until explicit apply. |
| Publish NEW_ONLY | Atomically switch future admissions to a new version. Existing runs retain their graph and content. |
| Publish UNSENT_AND_NEW | For compatible content-only edits, publish the new version and record an override for the stable email step in older in-progress versions. Resolve latest applicable override under the final send gate. Preserve timing, previous decisions and sent/in-flight revisions. Count only affected readers. Reject incompatible structural edits for this scope with 409 and allow NEW_ONLY. |
| Turn off FINISH | Stop admissions, keep current runs executing, expose inside count and expected last date where predictable. Re-enable admits new events without duplicating these runs. |
| Turn off STOP | Close admissions and fence all current generations immediately. Cancel unsent jobs and mark runs REMOVED in bounded batches. Re-enabling cannot release old work. |
| Send next now | Advance one pending email past waits, never bypass a check or send a second copy. Reject ambiguous, non-email or already-claimed targets. Anchor later waits to actual execution. |
| Take out | Terminal REMOVED for one enrollment. Preserve subscriber and historical results. Revoke outstanding claims before transport. |
| Delete | Soft-delete, immediately fence pending sends, hide from ordinary lists, retain history for undo. Do not physically purge in this project. |
| Undo | For delete, off, live save and step removal, store a short-lived operation token and prior revision. Proposed 30-second window. Hold reversible cancellations until expiry, fenced from dispatch. Restore only if no conflicting intervening change. Never undo sent mail, consent changes or another actor’s edit. Restore previous content via a new revision. No event replay for the off interval. |
| Form becomes unavailable | Detect `FormsService.syncPublished` marking isLive false, page deletion/cascade and relevant edits. Turn off dependent triggers, retain last name/ID and reason, prevent new admissions, allow safe current runs to finish. Periodic reconciliation covers missed changes. Replacement validates form, identity policy and revision, updates binding and reactivates future entries without resetting historical totals. Closed intake is distinct from deletion. |

## 8. Open product and dependency decisions

Defaults below are implementation proposals wherever Figma does not specify behavior. Keep unresolved capabilities explicit and fail closed. Do not declare coverage for unavailable sources.

- Use the proposed defaults above for overlap, undo, real-wait tests, quiet windows, paid entitlement and threshold sources unless product guidance changes. Record the choices in the API documentation. Gate any new form confirmation notice on approval and an available proof-return path. A broad immediate live edit applies only to unchanged step identities.
- Confirm how a trusted reader timezone is populated. The API can store an optional validated value and use publication fallback. A fully local schedule depends on that data being supplied. For website clicks require a trusted reader identity source, approved link identifiers and consent. No anonymous-to-reader guessing. Expose unsupported capabilities separately from email clicks.
- Confirm external link verification infrastructure before promising external reachability. Keep user-controlled external requests out of the application process. No new infrastructure or dependency is authorized here.
- Activation estimates, time-based entry windows and automation expiry under billing holds need documented final limits. Proposed hold expiry is 72 hours after the email first becomes due and blocked, with a visible failure reason. Keep finished counts distinct from canceled or failed runs.

## 9. Reports and query contracts

Use real data, stable step IDs and version-aware subjects. Distinguish unavailable metrics (null with reason) from measured zero. Test runs never enter these queries. Bound expensive joins to the publication and selected time range. Start with indexed queries, then use tested daily aggregates if query plans require them.

| Output | Definition |
|---|---|
| Dashboard summary | Sent = production SES accepts during current publication-local month. Delta vs same elapsed period last month. Opened = weighted tracked open rate on that cohort, change in percentage points. Include comparable ordinary newsletter rate separately. Inside now = running enrollment count, including draining runs. |
| List rows | Name, trigger summary, configured EMAIL node count (“Sends”), inside, completed, open rate, state, draft flag, off reason and timestamps. Count configured nodes separately from messages actually sent. Use lifetime run totals across versions. |
| Results | First activation date, lifetime completed, completed this month, opened, newsletter benchmark, inside now, activity/empty state, health and attention reason. Completed means normal path end, including an intentional early END. Report all-emails-finished separately for conditional paths. |
| Per email | Ordinal, stable ID, revision metadata, thumbnail, subject, offset, accepted, “Got it” = confirmed deliveries, opened and clicked. Keep historical removed steps identifiable. Lowest open-rate hint references an editable step only if at least two comparable tracked steps have deliveries. No generated subject suggestion required. |
| Readers inside | Current runs with subscriber id/name/email, signed-up date, next email/step, absolute dueAt, timezone and distinct emails opened out of delivered trackable messages for that enrollment. Never promise a future email before an unresolved branch. |

For each rate use 100 × distinct delivered messages with the relevant signal / eligible delivered messages. A reader opening a message five times contributes one. Two links clicked in one delivery contribute one clicked delivery. Use delivery cohorts by acceptance date, not event date. Exclude disabled or interrupted tracking for that metric. No denominator gives null. The existing publication comparison in `segments/segment-analytics-query.ts` uses lifetime counters. For a monthly or since-activation benchmark build a delivery-level query joining EmailDelivery to EmailSend by sendId, filtering by send.publicationId and delivery.sentAt in the same half-open period as automation acceptedAt. Require deliveredAt, send.trackOpens true and opensIncomplete false, count distinct (sendId,subscriberId) with openedAt. Use corresponding click flags for click comparisons. Never substitute lifetime counters for a monthly cohort. Test a prior-month delivery opened this month, an undelivered open and interrupted tracking. Report rates rounded once to one decimal. Repeated admissions count as separate journeys. Public counts must never include tests or cross-publication records.

## 10. Delivery sequence and definition of done

Start each implementation branch from current develop. Follow both AGENTS files. No pushes to protected branches, merges, infrastructure or production operations. Each row is a milestone, split further into working PRs targeting develop, aiming below 500 changed non-test lines each. Commit additive migrations with their owning code using `pnpm --filter @mail-budget/api db:migrate` on a local database. Never edit existing migrations. Keep production enrollment and dispatch disabled until the complete path is verified. New configuration needs safe examples and lead notification.

| Order | Scope | Tests before moving on |
|---|---|---|
| 1 | Workflow types, fixtures, validation, permissions, capability API | All six starters parse. Invalid paths, tenant references, unsupported steps, bad dates and cycles fail. |
| 2 | Draft persistence, single-email revisions, CRUD, copy and preflight | Stale editor conflict, detached copy, renderer contract, missing subject/preview, unsafe links, no send on draft. |
| 3 | Activation windows, idempotent commands, signup signal, welcome conflict, recent batches | Concurrent signup vs activation, BOTH and REPLACE, duplicate requests, stale confirmation, crash after commit, no unintended backlog. |
| 4 | Enrollment engine, waits, branch checks, tag and end, production mail adapter and event projection | Two workers, lease expiry, restart, ambiguous acceptance, no double send, DST/weekends, opt-out during wait, tracking off and late events. |
| 5 | Remaining sources and eligibility, each isolated behind capabilities | Real transaction rollback, duplicate segment deltas and refresh, verified form identity, spoof rejection, payment retries, overlapping subscriptions, quiet scans, anniversary, fifth unique open and click loops. |
| 6 | Explicit tests, additions, send-next, remove, live edits, both off modes, delete/undo and form repair | Test isolation and quotas, 320/48/272 preview, mutation races against worker, no replay on restore, old vs new content, deleted form keeps prior counts. |
| 7 | Dashboard, results, readers, diagnostics, API examples and rollout checks | Metrics fixtures, nulls, paging, deleted readers, cross-tenant and Contributor denial, mock-only end-to-end walkthrough and explain plans for large data. |

**Six prototype acceptance tests** in API e2e suites with a controllable clock and in-memory transport:

1. Create welcome starter, change a wait, edit and test, preflight and activate future only. New signup gets exactly days 0, 2 and 5 with default settings. Remove the middle email on a copy and verify 0/5.
2. Inspect results and readers, manually add an eligible group, expedite one email, remove a different run, edit while on under each scope, turn off under each mode, copy, delete and undo.
3. Empty subject on email 3 returns a step-specific problem. Correct and retry without losing the other drafts.
4. Existing welcome enabled forces explicit resolution. Both policies work. Rollback restores the old setting and queue if activation fails. Race the final legacy claim and new signup against preflight. Assert fresh confirmation or one coherent routing outcome, including uncertainty.
5. Simulate a failure before commit and lost response after commit. Same command yields exactly one live version and batch.
6. Remove the trigger form. Verify OFF, reason and retained results, replace the form, then verify only new eligible submissions enter.

**Regression cases from independent review.** Test an open just before a wait, one during it and one just after it on a single delivery. Repeat without the middle open, process the check late, then ingest a delayed event without rerouting. Exercise unsubscribe → resubscribe with pending signals, backfill, pending verification proofs and leased runs. Verify old work stays fenced. Exercise duplicate and expired form proof, a scanner GET, a missing opt-in and an unrecognized address. Compare current-month vs lifetime newsletter cohorts.

**Verification and handoff.** Add route rows to `apps/api/test/roles.e2e-spec.ts`, new focused Vitest and PostgreSQL e2e coverage plus regressions for welcome, newsletter events, segment bulk deletion, forms, payments and existing reports. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, local `docker compose up -d`, `pnpm --filter @mail-budget/api test:e2e` and `pnpm build`. Exercise the local API in a browser with test data only. Document request/response and error examples, role matrix, scheduling rules, event definitions and rollout in repository docs. Record any blocked check.

Before enabling, measure oldest due age, queue depth, unknown sends, suppressed sends, event matching lag, batch failures and holds. Provide an operator stop for new admissions and dispatch independently. On rollback suspend claims, allow active handoffs to settle, preserve data and reconcile uncertain sends before resuming. Deploy additive database support first and ensure all API replicas can route automation events before sending. Production action remains with the lead.
