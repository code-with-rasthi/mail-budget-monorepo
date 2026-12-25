# Publinn plans

What a publication owner pays Publinn. Not the paid plans an owner sells to readers; those are in [Reader payments](reader-payments.md).

Step 1 is built: the plans, their limits and the plan screen. Paying is step 2. Until then only the lead can give an account another plan, with the command below.

## Change a price, a limit or a text

Everything is in one file: [`apps/api/src/publinn-plans/plans.ts`](../apps/api/src/publinn-plans/plans.ts). Its first lines explain how. Restart (or deploy) the API and the dashboard shows the new values; nothing else needs a change.

- A mistake in the file stops the API from starting, and `pnpm --filter @mail-budget/api test` finds it before that. The message names the plan and the line to fix.
- Never rename or remove an `id`: it is saved with each account. An account with an unknown id gets the start plan for new things, but its emails keep going out, and the API writes an error in its log when it starts.

## Switch it on

| Setting of the API | Meaning |
| --- | --- |
| `PUBLINN_PLANS_ENABLED` | `true` turns on the limits and the plan screen. Off by default: everything works as before and nobody sees plans. |
| `PUBLINN_CONTACT_EMAIL` | Where owners ask for a plan without a fixed price. Empty hides the button. |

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

**Who sees what:** Owner, Admin and Member see **Settings → Plan & billing** and the notices. Only the Owner sees how many subscribers the account has, and the plans to choose from, because these are about all of their publications.

## In the code

- `plan-catalog.ts` checks the file and answers every question about it. `PublinnPlansService` asks it for an account. No other code may compare plan names: ask `requireFeature`, `subscriberRoom` or `emailsPaused`.
- Every refusal is a `403` with the code `publinn_plan_limit` and a message that names the plan to choose. The web app shows the message as it is.
- `publinn_account_plans` has one row per account that was given a plan. No row means the start plan.
- Tests use made-up plans (`test/publinn-test-plans.ts`), so changing `plans.ts` doesn't break them.
- A new feature needs a line in `PLAN_FEATURES`, a switch per plan and a text in `plans.ts`, and a `requireFeature` where it is used.
