# Mail Budget email engagement segmentation

## Architecture and scope

The first release should calculate dynamic audience segments from email sent through Mail Budget. The dashboard asks Mail Budget’s API for counts and matches. Mail Budget reads its own PostgreSQL database. Amazon SES sends the emails and publishes events to Amazon SNS. SNS sends the notifications to Amazon SQS, and a backend worker reads that queue. Subscriber identities, consent, segment rules, and send eligibility live in Mail Budget. [AWS SES event publishing](https://docs.aws.amazon.com/ses/latest/dg/monitor-using-event-publishing.html) · [AWS SNS-to-SQS setup](https://docs.aws.amazon.com/sns/latest/dg/subscribe-sqs-queue-to-sns-topic.html)

```text
Dashboard → Mail Budget API → PostgreSQL → sender worker → SES SendEmail
                                                              ↓
Dashboard ← Mail Budget API ← PostgreSQL ← event worker ← SQS ← SNS
```

The repo already has `Subscriber`, `EmailSend`, `EmailEvent`, subscriber CSV transfers, and an unsubscribe service. `EmailSend` represents a campaign-level send and `EmailEvent` is a starting point for event storage. The live sender, event worker, and segmentation API need to be built. The old segmentation tables are ignored by Prisma and may contain historical or simulated data. Use a new, explicitly live read model or a reviewed migration and keep legacy data outside live metrics. [Current Prisma schema](../apps/api/prisma/schema.prisma) · [Subscriber routes](../apps/api/src/subscribers/subscribers.controller.ts)

## 1. AWS resources to create

| Resource | Create or configure |
| --- | --- |
| SES sender identity | Choose one AWS Region for v1. Verify a sending domain under SES **Verified identities**, publish the Easy DKIM records in DNS, and check that authentication is working. Configure DMARC and plan SPF alignment if using a custom MAIL FROM domain. Start with a Mail Budget-controlled domain and store a publication-to-approved-sender mapping on the server. Custom customer sender domains can come later. |
| SES account settings | Use the SES sandbox for initial testing. Request production access in the sending Region before sending to normal, unverified recipients. Size the worker and its rate limiter to the actual SES daily quota and per-second send rate in that Region. Enable SES suppression for bounces and complaints and keep Mail Budget’s own publication-level suppression checks. |
| SES configuration sets | Create a newsletter configuration set with an enabled SNS event destination. Select `SEND`, `DELIVERY`, `OPEN`, `CLICK`, `BOUNCE`, `COMPLAINT`, `DELIVERY_DELAY`, and `REJECT`. Add `RENDERING_FAILURE` if using SES templates. If tracking can be disabled in Mail Budget, create a second set with the same delivery events and omit `OPEN` and `CLICK`. Choose the configuration set server-side and record the effective tracking settings on each send. |
| SNS | Create a **Standard** topic such as `mailbudget-prod-ses-events` in the same Region. The topic policy should allow the SES service to publish from the named configuration sets and expected AWS account. Subscribe the SQS event queue. Keep raw delivery off for v1 so the worker receives the SNS envelope and its `TopicArn` and `MessageId`. |
| SQS | Create a **Standard** event queue and a dead-letter queue. Set the event queue’s redrive policy, visibility timeout, and retention. Encrypt both queues. Restrict the event queue’s `sqs:SendMessage` resource policy to the SNS service and the expected topic ARN. Alarm on backlog age and messages in the dead-letter queue. |
| IAM and environments | Use distinct staging and production resources. The sender’s workload role needs `ses:SendEmail` scoped to approved sender resources. The consumer role needs queue access for receive, delete, visibility changes, and queue attributes as needed. Keep infrastructure setup permissions in the deployment role. Store Region, set names, topic ARN, and queue URL in server configuration. Use short-lived workload credentials. |

[SES setup and production access](https://docs.aws.amazon.com/ses/latest/dg/getting-started-sending.html) · [SES event types](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_EventDestinationDefinition.html) · [SES-to-SNS policy](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-sns.html) · [SQS dead-letter queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html) · [SES IAM permissions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_sesv2.html)

Provision these resources with the console or infrastructure as code. Relevant provisioning APIs include SES v2 `CreateEmailIdentity`, `CreateConfigurationSet`, and `CreateConfigurationSetEventDestination`, plus SNS `CreateTopic` and `Subscribe` and SQS `CreateQueue` and `SetQueueAttributes`. These are deployment operations. At runtime the sender uses the SES v2 `SendEmail` API through `@aws-sdk/client-sesv2`. The consumer uses `ReceiveMessage`, `DeleteMessage`, and `ChangeMessageVisibility` as needed through `@aws-sdk/client-sqs`. The dashboard calls the Mail Budget API. [SES v2 SDK](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/sesv2/) · [SQS receive command](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/sqs/command/ReceiveMessageCommand/)

For the application, proposed server settings are `AWS_REGION`, `SES_TRACKED_CONFIGURATION_SET`, `SES_UNTRACKED_CONFIGURATION_SET`, `SES_EVENT_TOPIC_ARN`, `SES_EVENT_QUEUE_URL`, and `SES_SENDING_ENABLED`. Start with sending disabled and keep the event worker available to finish processing notifications from earlier sends. Store approved From addresses per publication in the database.

## 2. Sender and data model

1. Create an `EmailSend` for the campaign with an immutable snapshot of the subject, rendered content or content version, approved sender, reply-to address, tracking policy, confirmed audience rules, and the actor who queued it. Store one recipient record per `(publicationId, sendId, subscriberId)` and schedule jobs durably. A repeated campaign submission with the same idempotency key should return the existing send.
2. Give each delivery attempt its own opaque ID before calling AWS. The worker reads the current subscriber record and rechecks consent, active status, current address, and suppressions immediately before sending. Claim work atomically so competing workers cannot send the same job. Limit throughput to the SES quota and the publication’s send allowance.
3. Call SES v2 `SendEmail` with exactly one address in `Destination.ToAddresses`, the approved `FromEmailAddress`, `Content`, `ConfigurationSetName`, and an `EmailTags` entry such as `delivery_attempt_id=<opaque ID>`. Include both HTML and text versions when appropriate. Save the returned `MessageId` and accepted timestamp. SES acceptance and delivery are separate states. Sending one message per recipient makes tracking attributable to a single recipient. [SES SendEmail API](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html) · [SES open and click tracking](https://docs.aws.amazon.com/ses/latest/dg/faqs-metrics.html)
4. Handle send failures by outcome. Retry an explicit throttling response with backoff. Record terminal errors and pause on identity or account problems. A timeout can leave acceptance unknown. Persist the attempt, reconcile against incoming SES events and the attempt tag, and surface unresolved sends for review before another attempt. An application idempotency key protects campaign submission and job creation. The SES v2 `SendEmail` request has no client idempotency-token parameter. [SES SendEmail request and errors](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html)

| Record | Required data and invariants |
| --- | --- |
| `EmailSend` | Campaign status, publication, immutable content version, sender, audience snapshot, audit fields, and send idempotency key. |
| Recipient and attempt | Publication, campaign, subscriber, status, effective tracking flags, provider account and Region, SES message ID, and queued/accepted timestamps. Use a unique provider key `(provider, account, region, messageId)` and enforce same-publication references in the database. |
| Event inbox | Expected SNS topic ARN and notification ID, received time, matching status, and a minimally retained payload for valid events that need retries or reconciliation. A unique notification key makes queue redeliveries safe. |
| Normalized `EmailEvent` | Delivery attempt/recipient, publication, event type, event timestamp, ingest timestamp, and necessary subtype metadata. Use stable provider feedback IDs when available. Retain redacted or canonical link identifiers only when needed. |
| Recipient engagement summary | First delivery/open/click timestamps, final delivery outcome, delay indicators, and eligibility-related flags. Add read indexes such as `(publicationId, subscriberId, acceptedAt)` and `(publicationId, sendId)` before larger launches. Keep rollups rebuildable from normalized events. |
| Saved segment | Publication, name, version, validated rules, date window, AND/OR condition mode, creator, and timestamps. Membership is evaluated against current metrics. A campaign retains a snapshot of the audience it actually selected. |

## 3. Event worker and payload mapping

In the recommended flow the SQS message body contains the SNS envelope. Check the expected `TopicArn` and message type, parse the SES event in the envelope’s `Message` string, and validate the SES event type, account, timestamp, and IDs. Join `mail.messageId` to the stored SES message ID using the configured account and Region. Use `mail.tags.delivery_attempt_id` to reconcile an early event only after confirming it matches a known local attempt and the expected recipient and sender. Derive the publication from that trusted record. [AWS notification payload fields](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-contents.html) · [AWS SES event JSON examples](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-examples.html)

| SES event | Mail Budget meaning |
| --- | --- |
| `Send` | SES accepted the message for processing. Join it to the same accepted attempt already recorded by the sender. |
| `Delivery` | The destination mail server accepted the message. Inbox placement is unknown. |
| `Open` | The tracking image was loaded. Privacy proxies can trigger it and image blocking can hide real opens. |
| `Click` | A tracked link was followed. Security scanners and automated clients can trigger it. |
| `DeliveryDelay` | Temporary delivery problem. Record the history and clear the current delay when the message reaches a final outcome. |
| `Bounce` | Delivery failed. Retain `bounceType` and `bounceSubType` so permanent and transient outcomes can be treated differently. A terminal bounce and a temporary delay are separate metrics. |
| `Complaint` | Reported spam. Record the event and block future sends for the affected subscriber. |
| `Reject` / `Rendering Failure` | The provider could not send the message. Surface it for campaign operations. |
| App unsubscribe | Use Mail Budget’s unsubscribe service as the source of truth. An SES `Subscription` event is relevant if SES-managed subscriptions are adopted later. |

For every valid message, insert the inbox key and normalized event and update the recipient summary or suppression state transactionally. Delete the SQS message only after durable completion, including when a valid unmatched message is saved for later reconciliation. Use event timestamps and explicit state transitions. A late `Send` must not undo delivery, and a late `DeliveryDelay` must not reopen a finalized delivery. Link events received before the API saves the provider ID by the verified attempt mapping, or reconcile the pending inbox after the sender writes the mapping. Deduplicate transport retries by topic ARN and SNS message ID. Count unique opens and clicks by campaign recipient, so repeated events or provider redispatches cannot increase the unique counts. Quarantine messages that fail validation or cannot be matched after the retry window. [SQS at-least-once delivery](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html)

### Direct SNS webhook alternative

If the deployment requires SNS-to-HTTPS, add `POST /v1/webhooks/aws/ses` as a machine-only endpoint. Verify the SNS signature using a maintained verifier, require an exact topic ARN allowlist, validate the AWS signing certificate URL before fetching it, and confirm subscriptions only after verifying the message. Deduplicate replays and respond successfully after durable intake. Payload size limits, timeouts, and rate limits apply. The SQS design avoids this public endpoint. [AWS SNS signature verification](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html)

## 4. Beehiiv-style metrics to calculate

Count metrics **per subscriber across distinct newsletter emails**. Start with 7-, 30-, and 90-day windows. Define the window by an email’s accepted timestamp, use UTC, and evaluate events through a recorded `asOf` time. A late event can update a subsequent preview. Under missing data, rates with no denominator return unavailable. Existing CSV subscribers are eligible to accumulate engagement on future sends. A subscriber import or a connection to AWS does not backfill historic beehiiv recipient events. [beehiiv segment conditions](https://www.beehiiv.com/support/article/14492964250007-segment-condition-charts-use-cases-and-examples)

| Condition | Proposed Mail Budget calculation |
| --- | --- |
| Unique sends | Distinct campaign-recipient records with an accepted SES attempt, including those that later fail. Retries of the same logical email count once. Show delivered separately. |
| Unique opens | Distinct tracked emails for which an `Open` was recorded. Opening one email five times contributes one. |
| Open rate | Delivered, open-tracked emails with a recorded open divided by delivered, open-tracked emails. This is Mail Budget’s proposed denominator. Document it explicitly for product comparisons. |
| Unique clicks | Distinct tracked emails with at least one recorded click on an eligible link. Exclude operational links such as unsubscribe. |
| Click rate | Delivered, click-tracked emails with at least one recorded click divided by delivered, click-tracked emails. |
| Click-to-open rate | Of the opened emails eligible for both kinds of tracking, divide emails that also recorded a click by the number of opened emails. A click without a recorded open still counts toward unique clicks. |
| Deferred messages | Distinct emails with any `DeliveryDelay`. A message that later delivers can count in both the historic delay and the delivered total. Show currently delayed separately. |
| Bounced messages | Distinct emails with a terminal `Bounce` event, with a permanent-bounce breakdown. |
| Verified unique clicks and verified click-to-open rate | Add after a validated bot-filtering or first-party verification signal exists. Keep the raw click counts and label the verified measures unavailable until then. beehiiv applies its own filtering. [beehiiv verified clicks](https://www.beehiiv.com/support/article/28404633659159-understanding-verified-clicks-for-accurate-email-engagement-metrics?via=luc) |

For example, if someone was sent 10 emails and 8 were delivered with tracking enabled, their 4 observed opens give a 50% open rate. If they clicked 2 of those 4 opened emails, their click-to-open rate is 50%. A segment such as **No recorded clicks** should also require a minimum sample, for example at least five delivered, click-tracked emails. That keeps new or untracked subscribers from being classified as disengaged.

## 5. Mail Budget endpoints to build

All dashboard paths below are proposed under `/v1/publications/:publicationId`. The app uses its existing publication membership guard, then checks distinct newsletter and segment permissions. Owner/Admin can be the default for sending, managing saved segments, seeing member-level matches, and exporting. Editors can see aggregate analytics under the existing policy. Grant Editor sending access through a deliberate permission decision. [Current permission matrix](../apps/api/src/access/permissions.ts) · [Current publication guard](../apps/api/src/access/publication-access.guard.ts)

| Endpoint | Behavior |
| --- | --- |
| `POST /email-sends/preview` | Validate sender, content version, and audience source. Show eligible and excluded counts. |
| `POST /email-sends` | Queue the confirmed campaign, bind the selected segment version if used, snapshot the eligible audience, use an idempotency key, and return `202` with a send ID. |
| `GET /email-sends/:sendId` | Return send progress, failure counts, and accepted, delivered, and suppressed totals. |
| `GET /email-sends/:sendId/metrics` | Return permission-scoped campaign totals and explicitly defined rates. |
| `POST /segments/preview` | Validate metrics, comparisons, and date window. Return `asOf`, data coverage, matching count, and currently send-eligible count. |
| `GET /segments` and `POST /segments` | List and save publication-scoped rules. |
| `PATCH /segments/:segmentId` and `DELETE /segments/:segmentId` | Update with version checking or archive the segment. |
| `GET /segments/:segmentId/members` | Return a cursor-paginated list for callers allowed to view subscriber records. |

Support a bounded rule set with a fixed metric and operator allowlist. Start with **All conditions** and **Any condition**, plus numeric comparisons. Implement rates using explicit precision and bound SQL parameters. Keep raw email addresses out of count-only previews. Resolve the latest segment at send preparation, require confirmation if the selected revision changed, and recheck suppression at dispatch. If segment CSV export is added later, reuse subscriber transfer authorization, audit, and CSV escaping.

## 6. Launch requirements and acceptance tests

- **Consent and unsubscribe.** Keep Mail Budget’s publication-scoped subscriber state authoritative. Block opted-out, permanently bounced, complained, and suppressed recipients before sending. Apply the applicable permanent bounce and complaint events without reactivating a subscriber from a later delivery or click. Keep a visible footer link. Add a publication-scoped one-click unsubscribe HTTPS POST with `List-Unsubscribe` and `List-Unsubscribe-Post` headers and verify DKIM coverage on real messages. Reuse the existing unsubscribe service for the state change. Keep unsubscribe links outside engagement tracking. [RFC 8058](https://www.rfc-editor.org/info/rfc8058/) · [Gmail sender guidelines FAQ](https://support.google.com/mail/answer/14229414?hl=en)
- **Data protection and abuse controls.** Only allow approved sender identities. Require server-side publication access, audit who queued or exported an audience, put quotas and a send-pause switch on campaigns, and keep sender credentials out of UI and logs. Minimize stored URLs, IP addresses, headers, and raw payloads. Treat newsletter HTML and link metadata as untrusted. Define retention for raw events, normalized metrics, and suppression records.
- **Local tests.** Run synthetic events in an isolated test dataset. Use the dummy subscriber CSV to test rule evaluation, duplicate notifications, out-of-order events, missing snapshots, wrong publication, and unsubscribes between queueing and dispatch. Keep those results outside live analytics.
- **Staging tests.** Use the SES mailbox simulator for success, bounce, and complaint. Use controlled verified inboxes for real opens, clicks, headers, and unsubscribe behavior. Use deterministic saved fixtures for delays, duplicate delivery, and events arriving before send persistence. Check that the same SES message ID appears in the provider response, the queued event, and PostgreSQL. [SES mailbox simulator](https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html)
- **Production checks.** Alert on queue age, dead-letter messages, unmatched events, unresolved send outcomes, provider throttling, and bounce or complaint spikes. Monitor the initial batch on a small opted-in audience. Launch with the event pipeline, aggregate stats, and segment previews. Enable sending to a saved segment after validating audience snapshots and the final eligibility check.
