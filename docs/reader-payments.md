# Reader payments

What a paying reader looks like in our database, for whoever builds locked posts, reader sign-in, cancelling and refunds.

## How a reader becomes Paid

1. A reader signs up on a published website. If the publication has a `LIVE` plan and its owner's Stripe account is `READY`, the answer carries a token in `X-Subscriber-Checkout-Token`, and the website opens `/subscribe/plan`. Otherwise sign-up works as before.
2. The reader picks a plan. `POST /v1/public/sites/:slug/checkout` opens Stripe Checkout on the **owner's** account, so the money goes straight to them. Price, currency and free days come from `paid_plans`.
3. Stripe sends a signed message to `/v1/stripe/webhook`. We read the subscription from Stripe, save it, and set `subscribers.tier`.
4. The reader comes back to `/subscribe/done`, which only shows what step 3 saved.

`/subscribe/plan` and `/subscribe/done` belong to us on every published website; a writer's own page at one of these addresses is not shown.

The token lasts one hour and names one new reader. An address that was already on the list gets a token that looks the same and opens nothing. So **someone who signed up earlier can't upgrade yet**: that needs reader sign-in.

## What to read

**Can this reader open paid posts?** Read `subscribers.tier`. `PAID` means yes. Nothing else is needed.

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

**`reader_checkouts`**: visits to Stripe's payment page. These are **not payments**. At most one per reader has no `closed_at`.

## What each status means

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

## If you change something at Stripe

Call Stripe with the row's `stripe_account_id`, then `ReaderSubscriptionsService.sync(accountId, subscriptionId)`, or wait for the webhook. Don't write `status` or `tier` yourself. Every call to Stripe goes through `StripeGateway`.

## Not solved yet

- On live, all visitors share one rate limit, because the API doesn't read a visitor's real address behind Cloudflare. For example, only 10 payment pages a minute can be opened in total. This is older than reader payments and affects every public route that is limited by address. Fix it before real payments are switched on.
- Deleting a paying subscriber or a publication does **not** stop Stripe from charging. The row stays in `reader_subscriptions`.
- After an ownership transfer, existing subscriptions keep paying the old owner.
- If an owner disconnects Publinn in Stripe, charges go on but messages stop, so those readers stay Paid.
- Readers can't cancel by themselves, though the plan screen says "Cancel any time". Build that before real payments are switched on.
- A deleted reader who signs up again is new to us, and could get free days or a subscription twice.

## Try it on your computer

Use Stripe **test** keys only; the API refuses live ones.

1. Put your test key in `STRIPE_SECRET_KEY` in `apps/api/.env`, and run `stripe login` once.
2. Send Stripe's messages to your computer. The command prints a `whsec_…` secret for `STRIPE_WEBHOOK_SECRET`:

   ```bash
   stripe listen --events account.updated,capability.updated,account.application.deauthorized,checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed --forward-connect-to localhost:4000/v1/stripe/webhook
   ```

3. Start the apps with `pnpm dev`. In Paid Plans, connect Stripe with its test details and put a plan live. Publish the website.
4. Open `http://<slug>.localhost:3000`, sign up with a new address, and pay with card `4242 4242 4242 4242`, any later date and any code. `4000 0000 0000 0002` is declined.
5. To end a subscription, cancel it in the owner's test Dashboard on Stripe. The reader turns Free.

The API tests need no Stripe: `apps/api/test/reader-checkout.e2e-spec.ts` uses a stand-in with real signature checks.
