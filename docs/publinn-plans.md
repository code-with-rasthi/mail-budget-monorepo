# Publinn plans

What a publication owner pays Publinn. Not the paid plans an owner sells to readers; those are in [Reader payments](reader-payments.md).

Owners pay monthly with Stripe, and the money goes to Publinn's **own** Stripe account. The lead can also give an account a plan without paying, with the command below.

## Change a price, a limit or a text

Everything is in one file: [`apps/api/src/publinn-plans/plans.ts`](../apps/api/src/publinn-plans/plans.ts). Its first lines explain how. Restart (or deploy) the API and the dashboard shows the new values; nothing else needs a change.

- A mistake in the file stops the API from starting, and `pnpm --filter @mail-budget/api test` finds it before that. The message names the plan and the line to fix.
- **A new price is for new purchases.** The API makes the matching price in Stripe by itself; never make or copy one by hand. Whoever pays already keeps their price until they change plan, and their screen shows what they really pay.
- Only plans with a price of at least 1 and a fixed number of subscribers can be bought. Price `0`, `'contact'` and the start plan can't.
- Changing `currency` doesn't touch running payments. Those owners can cancel and buy again, but not switch plans.
- The order of the plans decides what is an upgrade (a later plan) and a downgrade (an earlier one).
- Never rename or remove an `id`: it is saved with each account. An account with an unknown id gets the start plan for new things, but its emails keep going out, and the API writes an error in its log when it starts.

## Switch it on

| Setting of the API | Meaning |
| --- | --- |
| `PUBLINN_PLANS_ENABLED` | `true` turns on the limits and the plan screen. Off by default: everything works as before and nobody sees plans. |
| `PUBLINN_CONTACT_EMAIL` | Where owners ask for a plan without a fixed price. Empty hides the button. |
| `STRIPE_SECRET_KEY` | The key of Publinn's Stripe account, shared with reader payments. Only test keys are accepted for now. |
| `STRIPE_PUBLINN_WEBHOOK_SECRET` | The secret of the webhook for Publinn's own account. **Without it nobody can buy**, and the screen says "Upgrades open soon". |

Switching plans off, or removing the secret, stops buying but **not** the payments that run: Stripe goes on charging. Cancel those in Stripe first.

### Set up Stripe (once per Stripe account)

1. **Webhook.** Add a second endpoint, `<API_URL>/v1/stripe/publinn-webhook`, for events from **Your account** (the reader payments endpoint listens to *Connected accounts*). Choose: `checkout.session.completed`, `customer.updated`, `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`, `.pending_update_applied`, `.pending_update_expired`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.voided`, `subscription_schedule.updated`, `.released`, `.canceled`. Its signing secret is `STRIPE_PUBLINN_WEBHOOK_SECRET`.
2. **Failed payments** (Billing → Revenue recovery → Retries): choose how long Stripe retries, and *cancel the subscription* after that.
3. **Emails** (Billing → Customer emails): let Stripe email about failed payments, and send links to confirm a payment. Publinn itself shows notices in the dashboard but sends no emails about payments.
4. **Link** (Payments → Payment methods): turn it off if you want cards only. While it is on, the customer portal may also show a "Bank" choice. It confirms at once, so plans work with it too.

Products, prices and the settings of the customer portal are made by the API.

**Before you switch it on for live accounts:** everyone starts on the start plan. Give accounts that need more a plan first. An owner with more subscribers than their plan holds can't email readers from that moment.

## Give an account a plan

From the API's directory. It only shows what would change until you add `--apply`. In a shell opened with ECS Exec, set `DATABASE_URL` first, because only the container's start command does that:

```sh
export DATABASE_URL="postgresql://$DB_USER:$DB_PASSWORD@$DB_HOST:$DB_PORT/$DB_NAME"  # ECS only
node dist/set-publinn-plan.js owner@example.com                                       # shows the plan now
node dist/set-publinn-plan.js owner@example.com lite                                  # what would change
node dist/set-publinn-plan.js owner@example.com lite --apply                          # changes it
node dist/set-publinn-plan.js owner@example.com enterprise --subscribers 500000 --apply
```

If the account pays through Stripe, the command says so and changes nothing. Add `--stop-paying` to end that payment **now**; Stripe pays nothing back by itself, so refund by hand if you want to. This needs `STRIPE_SECRET_KEY`.

**A given plan always comes first.** While an account has one, it can't buy anything. Give the start plan (`free`) to take it back: a plan they pay for then counts again, or they can buy one.

`--subscribers` is only for plans whose limit is `'custom'` in the file, and is needed there. It works while plans are switched off, so accounts can be prepared.

## The rules

- **The plan belongs to the owner's account** and covers all publications they own. Admins and Members follow the owner's plan, not their own. An old publication with several Owners follows the first one.
- **Counted are active subscribers**, together over those publications. People who unsubscribed, bounced or complained don't count, nor do deleted publications.
- **Nothing is ever removed, disconnected or hidden because of a plan.** Domains, sending addresses and live reader plans that exist keep working, also after a downgrade. Only new ones are refused.

| What | Without room, or without the feature |
| --- | --- |
| Own website domain, own sending domain | Can't add a new one. Checking and changing an existing one works. |
| Paid plans for readers | Can't create one or put one live. Live ones stay live and can be edited. |
| Import and pasted addresses | Adds as many as fit; the rest are listed as skipped. Two imports at once can't pass the limit. |
| Sign-up on the website | Always saved. |
| Emailing a post, while **over** the limit | Refused. At the limit it still works. |
| A scheduled post, while over | Stops before the first email, goes back to draft and says why. It never goes to a part of the readers. |
| A send that has started | Finishes, also with **Try again**. |
| Welcome email, while over | Waits, and goes out when there is room again. Dropped after 3 days. |
| Test emails, form notifications | Always work. |

**Transferring ownership** is always possible. The publication then follows the new owner's plan and counts there. If it doesn't fit, emails pause until they upgrade or remove some.

## Paying

| The owner | What happens |
| --- | --- |
| Buys | Stripe's payment page. The plan counts once Stripe confirmed it to our server. |
| Upgrades | The confirmation shows the exact amount, Stripe charges it and the plan starts at once. If the card is declined, nothing changes and nothing stays open. If the bank wants a confirmation, the old plan stays until it is done (23 hours at most). |
| Downgrades or cancels | At the end of the paid month. **Keep …** undoes it until then. Nothing is paid back. |
| Cancels while a payment has failed | At once, because that month was never paid. The open invoice is dropped. |
| Changes the card, sees invoices | Stripe's customer portal. It can't change, pause or cancel a plan. |
| Has a renewal that fails | Keeps the plan while Stripe retries, with a notice on every dashboard page. When Stripe gives up, the subscription ends, its open invoices are dropped and the account is on the start plan. |

- Only an Owner can buy. Billing is always about the signed-in person's own account: `/v1/account/publinn-billing/…` takes no account or publication.
- **After a transfer** the old owner goes on paying for their own account. Under **Plan & billing** they still see that and can stop it. As a Contributor they don't have that screen; they see it again once they own a publication.
- An account has one payment page and one running subscription at a time.

**Who sees what:** Owner, Admin and Member see **Settings → Plan & billing** and the notices. Only the Owner sees how many subscribers the account has, and the plans to choose from, because these are about all of their publications.

## In the code

- `plan-catalog.ts` checks the file and answers every question about it. `PublinnPlansService` asks it for an account. No other code may compare plan names: ask `requireFeature`, `subscriberRoom` or `emailsPaused`.
- Every refusal is a `403` with the code `publinn_plan_limit` and a message that names the plan to choose. The web app shows the message as it is.
- `publinn_account_plans` has one row per account that was given a plan. `publinn_subscriptions` is our copy of what is paid. The given plan counts first, then the paid one, then the start plan.
- `src/publinn-billing` does the paying. `PublinnStripe` has every call to Stripe, and never names a connected account. `src/payments` is about readers. They share only `StripeConnection` (the key, signatures and errors), no tables and no webhook.
- `planAction` in `account-billing.ts` decides which button a plan has, and the server accepts nothing else.
- `PublinnSubscriptionsService.sync` is the only writer of `publinn_subscriptions`. Webhooks, coming back from Stripe and the daily check all call it: it asks Stripe and saves the answer, and an older answer never replaces a newer one. If you change something at Stripe, call it afterwards.
- The Stripe product of a plan has the id `publinn_plan_<id>`. That is how we know which plan somebody pays for.
- **If an account is deleted**, its subscription row stays with an empty `user_id`, and the daily check ends the subscription in Stripe. There is no delete-account button yet; one should end the subscription right away.
- Tests use made-up plans (`test/publinn-test-plans.ts`), so changing `plans.ts` doesn't break them.
- A new feature needs a line in `PLAN_FEATURES`, a switch per plan and a text in `plans.ts`, and a `requireFeature` where it is used.

## Try it on your computer

Use Stripe **test** keys only; the API refuses live ones.

1. In `apps/api/.env`, set `PUBLINN_PLANS_ENABLED=true` and put your test key in `STRIPE_SECRET_KEY`. Run `stripe login` once.
2. Send Stripe's messages to your computer. The command prints a `whsec_…` secret for `STRIPE_PUBLINN_WEBHOOK_SECRET`:

   ```bash
   stripe listen --events checkout.session.completed,customer.updated,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,customer.subscription.pending_update_applied,customer.subscription.pending_update_expired,invoice.paid,invoice.payment_failed,invoice.payment_action_required,invoice.voided,subscription_schedule.updated,subscription_schedule.released,subscription_schedule.canceled --forward-to localhost:4000/v1/stripe/publinn-webhook
   ```

3. Start the apps with `pnpm dev`, and open **Settings → Plan & billing** as an Owner.
4. Pay with `4242 4242 4242 4242`, any later date and any code. For an upgrade that fails, first choose `4000 0000 0000 0341` in **Card and invoices**; for one that asks the bank, `4000 0027 6000 3184`.

The API tests need no Stripe: `apps/api/test/publinn-billing.e2e-spec.ts` uses a stand-in with real signature checks.
