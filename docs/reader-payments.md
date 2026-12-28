# Reader payments

What a paying reader looks like in our database, for whoever builds on it. How posts are locked and how readers sign in is in [reader-access.md](reader-access.md).

## How a reader becomes Paid

1. A reader signs up on a published website. If the publication has a `LIVE` plan and its owner's Stripe account is `READY`, the answer carries a token in `X-Subscriber-Checkout-Token`, and the website opens `/subscribe/plan`. Otherwise sign-up works as before.
2. The reader picks a plan. `POST /v1/public/sites/:slug/checkout` opens Stripe Checkout on the **owner's** account, so the money goes straight to them. Price, currency and free days come from `paid_plans`.
3. Stripe sends a signed message to `/v1/stripe/webhook`. We read the subscription from Stripe, save it, set `subscribers.tier`, and then read its Stripe invoices into `reader_payments`.
4. The reader comes back to `/subscribe/done`, which only shows what step 3 saved.

`/subscribe/*` and `/my-account` belong to us on every published website; a writer's own page at one of these addresses is not shown.

The token lasts one hour and names one new reader. An address that was already on the list gets a token that looks the same and opens nothing. Somebody who signed up earlier **signs in with an email link first**, and then buys with that session.

## What to read

**Can this reader open paid posts?** Read `subscribers.tier`. `PAID` means yes. Nothing else is needed. It is read on every request, so a reader whose payment ends loses access at once.

**`reader_subscriptions`**: one row per Stripe subscription. A reader can have old, ended rows.

| Field | Meaning |
| --- | --- |
| `subscriber_id` | The reader. Null if they were deleted; Stripe may still charge them. |
| `plan_id`, `plan_name` | The plan. The id is null if the plan was deleted; the name is from the day they paid. |
| `billing_period`, `price_cents`, `currency` | What this reader pays. Use these, not the plan's price, which may have changed. |
| `status` | See below. |
| `trial_ends_at` | End of the free days, also after they are over. Null without free days. |
| `current_period_end` | Paid (or free) until then. |
| `cancel_at_period_end`, `cancels_at` | Set to cancel, and when. The reader stays Paid until then. |
| `ended_at` | When it ended. |
| `stripe_account_id`, `stripe_customer_id`, `stripe_subscription_id` | For calls to Stripe. Always use this row's `stripe_account_id`, not the current owner's. |
| `checked_at` | When Stripe was asked. An older answer never replaces a newer one. |
| `payments_checked_at` | When Stripe was last asked for this subscription's invoices; older payment answers never replace newer ones. |
| `next_check_at` | When the daily background job will re-check this subscription and its invoices with Stripe. Null once ended for 30 days or the Stripe account is disconnected. |

**`reader_payments`**: one row per Stripe invoice of a known `reader_subscriptions` row. Draft invoices and `$0` invoices (such as a free trial) are never inserted; an already-saved invoice that is later voided or credited to `$0` is updated in place.

| Field | Meaning |
| --- | --- |
| `subscription_id` | The `reader_subscriptions` row this invoice belongs to. |
| `stripe_invoice_id` | Stripe's invoice id (unique). |
| `status` | `OPEN`, `PAID`, `UNCOLLECTIBLE`, or `VOID`. See below. |
| `amount_cents` | `amount_paid` when `PAID`, otherwise `amount_due`. For `PAID` rows this also includes amounts the owner marked as paid outside Stripe, and can be `0` after a credit note — lists should skip `0`. |
| `refunded_cents` | Running total of `amount_refunded` across the charges that paid this invoice (no refund dates). |
| `currency` | Three-letter currency code, upper-cased. |
| `billing_period` | `MONTHLY` or `YEARLY`, derived on insert from the chosen non-proration subscription line (over 32 days is `YEARLY`, otherwise `MONTHLY`), falling back to the subscription's current period. Never changed on update, so old payments keep their label after a plan switch. |
| `period_start`, `period_end` | The service period this payment covers, taken from the invoice's last-ending subscription line (not `invoice.period_start`/`end`). |
| `attempt_count`, `next_attempt_at` | Payment attempts made so far, and when Stripe will retry next (null unless `OPEN` with a retry scheduled). |
| `invoiced_at`, `paid_at` | When Stripe created the invoice, and when it was paid (`status_transitions.paid_at`, null until paid). |
| `checked_at` | When Stripe was asked for this row. |

**How `reader_payments` is filled**:
- Every subscription, invoice (`invoice.paid`, `invoice.payment_failed`, `invoice.updated`, `invoice.voided`, `invoice.marked_uncollectible`) and refund (`charge.refunded`) webhook triggers a read from Stripe after the subscription itself is saved. Because a Stripe charge has no invoice id in this API version, `charge.refunded` re-reads every saved subscription of that `(stripe_account_id, stripe_customer_id)`.
- A background job (`ReaderPaymentsSyncService`) also re-checks due subscriptions once a day (`next_check_at`), importing past invoices for existing rows and catching missed webhooks. Failed checks retry in an hour; ended subscriptions are checked daily for 30 days after `ended_at` and then stop (`next_check_at = null`), even after a failed check. A refund whose message was missed more than 30 days after the subscription ended is not recovered by itself; checks also stop for disconnected accounts.

**`reader_checkouts`**: visits to Stripe's payment page. These are **not payments**. At most one per reader has no `closed_at`.

## Paid Plans overview

These reads are under `/v1/publications/:publicationId/payments`. Owners and Admins can read the first two from our database, even when Stripe is down.

**GET /overview** uses the publication’s time zone. A paid invoice above zero needs both period dates. Coverage includes the start and excludes the end. A full refund removes that period. A free trial alone never counts. No period runs past `ended_at`. The counted period with the latest start runs until `ended_at` if set, or stays open while `ACTIVE` or `PAST_DUE`, so late renewals and retries keep counting.

- `paidReaders` counts each reader once. A deleted reader counts once per subscription. `totalReaders` is the Subscribers screen’s active email count, so it can be smaller than the paid count or even zero.
- `monthlyEarnings` adds each paying subscription’s price before fees, with yearly prices divided by 12. We round the total once. Partial refunds do not lower the price. Both changes compare now with the start of this month, using today’s subscription prices for both dates. Refund dates are unavailable.
- `stoppedThisMonth` counts readers who paid at some point this month and no longer pay. The percentage uses everyone who paid at any point this month, or is null if nobody did.
- `months` gives 11 month-end counts, oldest first, then the current count.
- `failedCards` counts readers with an attempted open invoice on a past-due subscription. The retry date is the earliest future attempt, or null.

**GET /history** lists invoices newest first by invoice date, showing the payment date when available. It skips void, zero and unattempted open invoices. Filter by `status` (`PAID`, `PARTLY_REFUNDED`, `REFUNDED`, `TRYING_AGAIN` or `FAILED`). `TRYING_AGAIN` includes each attempted open invoice with a scheduled retry or a past-due subscription, so the list can have more rows than `failedCards.readers`. Pass `next` as `after` for another page. `limit` is 1–100, default 5.

**GET /payout** asks Stripe for the current Owner’s earliest pending or in-transit payout and available plus pending balance per currency, in the smallest currency unit. Payouts due before midnight UTC 14 days ago are hidden even if they’re still on their way. Only the Owner can see this. Both cover the **whole Stripe account**, including other publications. After a transfer, old subscriptions still pay the old owner and still count in this publication’s reports.

## What each status means

### Subscription statuses (`reader_subscriptions.status`)

| Status | Meaning | Tier |
| --- | --- | --- |
| `TRIALING` | In the free days; a card is saved | Paid |
| `ACTIVE` | Paying | Paid |
| `PAST_DUE` | A payment failed and Stripe is trying again | Paid |
| `UNPAID` | Stripe gave up trying; the subscription still exists | Free |
| `PAUSED` | Paused in Stripe | Free |
| `CANCELED` | Ended | Free |
| `INCOMPLETE` | The first payment is not finished | Free |
| `INCOMPLETE_EXPIRED` | The first payment never finished | Free |

The rule is `tierFor` in `apps/api/src/payments/reader-subscription-state.ts`. Change it only there. A reader is Paid while any of their subscriptions counts. Readers who never had a subscription are not touched, so a tier that came from an import stays.

Paying never changes `subscribers.status`: someone who unsubscribed from emails stays unsubscribed.

### Payment statuses (`reader_payments.status`)

| Status | Meaning |
| --- | --- |
| `PAID` | Paid, including amounts the owner marked as paid outside Stripe or `0` after a credit note. Check `refunded_cents` for refunds, and skip `amount_cents = 0` in lists. |
| `OPEN` | Finalized and awaiting payment; Stripe may still be retrying (`next_attempt_at`). |
| `UNCOLLECTIBLE` | Stripe gave up trying to collect this invoice. |
| `VOID` | Canceled after being finalized; kept so a previously saved `OPEN` invoice stops looking due. |

## Readers managing their plan

On `/my-account`. The website's server passes the reader's session on, after checking that the request came from the same website. The API only touches a subscription of that reader (`ReaderPlanService`).

| Button | API, under `/v1/public/sites/:slug/session` | What happens |
| --- | --- | --- |
| Cancel plan | `POST plan/cancel` | Stripe ends the subscription at the end of the period. The reader stays Paid until then. Repeating it changes nothing |
| Update card | `POST plan/card` | Opens Stripe's page (Checkout in `setup` mode) on the owner's account. We never see the card |
| (back from Stripe) | `POST plan/card/saved` | Charges the subscription to the new card, and tries a failed payment again, once per card |

- `checkout.session.completed` does the same as `plan/card/saved`, for readers who close the page early. The webhook endpoint already gets this event, so Stripe needs no new setup.
- The subscription's metadata has `publinn_card_page_id`, the last card page we used. An old message can't bring an old card back.
- After `UNPAID` (Stripe gave up), only the newest invoice is paid, not the months without access.
- If the owner disconnected Stripe, the reader sees the plan and is asked to contact the publication (`409 plan_not_manageable`).
- We don't use Stripe's customer portal. Its card page changes only the customer's default card, and a subscription with its own card ignores that. Stripe's docs also say to set the portal up for the platform, not for a connected account.

## If you change something at Stripe

Call Stripe with the row's `stripe_account_id`, then `ReaderSubscriptionsService.sync(accountId, subscriptionId)` and `ReaderPaymentsService.sync(accountId, subscriptionId)`, or wait for the webhook. Don't write `status`, `tier` or payment rows yourself. Every call to Stripe goes through `StripeGateway`.

## Not solved yet

- Disputes and chargebacks are **not** recorded in `reader_payments` (`refunded_cents` tracks Stripe refunds only).
- Deleting a paying subscriber or a publication does **not** stop Stripe from charging. The row stays in `reader_subscriptions`.
- After an ownership transfer, existing subscriptions keep paying the old owner.
- If an owner disconnects Publinn in Stripe, charges go on but messages stop, so those readers stay Paid.
- Readers can't undo a cancellation. They can buy again once the plan has ended.
- A bank that asks the reader to approve a retried payment (3D Secure) counts as a failed payment.
- A deleted reader who signs up again is new to us, and could get free days or a subscription twice.

## Try it on your computer

Use Stripe **test** keys only; the API refuses live ones. Any existing webhook endpoint registered in Stripe must also subscribe to the invoice and refund events below.

1. Put your test key in `STRIPE_SECRET_KEY` in `apps/api/.env`, and run `stripe login` once.
2. Send Stripe's messages to your computer. The command prints a `whsec_…` secret for `STRIPE_WEBHOOK_SECRET`:

   ```bash
   stripe listen --events account.updated,capability.updated,account.application.deauthorized,checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,invoice.paid,invoice.payment_failed,invoice.updated,invoice.voided,invoice.marked_uncollectible,charge.refunded --forward-connect-to localhost:4000/v1/stripe/webhook
   ```

3. Start the apps with `pnpm dev`. In Paid Plans, connect Stripe with its test details and put a plan live. Publish the website.
4. Open `http://<slug>.localhost:3000`, sign up with a new address, and pay with card `4242 4242 4242 4242`, any later date and any code. `4000 0000 0000 0002` is declined.
5. Cancel or change the card on `/my-account`. To end a subscription at once, cancel it in the owner's test Dashboard on Stripe. The reader turns Free.

The API tests need no Stripe: `apps/api/test/reader-checkout.e2e-spec.ts` uses a stand-in with real signature checks.
