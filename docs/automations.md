# Automations

Emails that send themselves when a reader does something. The screens and the API are both built and connected. They stay hidden until the steps under "Before launch" are done.

## Turning the screens on

`NEXT_PUBLIC_AUTOMATIONS` decides what the screens do. The value is read when the web app is built or started.

| Value | What happens |
| --- | --- |
| empty, or anything else | The menu entry is hidden and the pages say that they are not available yet. Use this for customers |
| `demo` | Sample data, kept in the browser's local storage for each publication. No automation route is called and no email is sent |
| `api` | The real API. What only the samples have is not shown, and its functions fail instead of answering with sample data |

Open **Automations** under **Email** in the menu. People need the `publication.update` permission. In `demo`, the dashed bar at the top of the list lets you try a lost connection, a missing mailing address and an empty list, and start again with the first samples.

## Where things are

| File in `apps/web/src/dashboard` | What it holds |
| --- | --- |
| `automations-api.ts` | Every function the screens call, with its API route. It picks the API or the samples |
| `automation-live.ts` | The calls to the API |
| `automation-mapping.ts` | What the API answers, and how that becomes what the screens show |
| `automation-requests.ts` | One `Idempotency-Key` for each click, sent again when the API is busy or the answer got lost |
| `automation-undo.ts` | The last change that can be undone, kept in memory |
| `automation-last-test.ts` | The id of the last test of each automation, kept in the browser |
| `automation-demo.ts`, `automation-demo-runs.ts`, `automation-demo-seed.ts` | The sample answers |
| `automation-workflow.ts` | The steps of an automation in the API's shape, and the rules for changing them |
| `automation-words.ts` | Sentences, day labels, problems and changes in words |
| `automation-starters.ts`, `automation-emails.ts` | The ready-made goals, starts and emails |

The screens are in `apps/web/src/components/dashboard`, in the files that start with `automation`.

## What is connected

Everything the API has a route for:

- The list with its totals, and making, renaming, copying and deleting an automation.
- The steps and emails, and the choices of forms, segments, plans, tags and links.
- "Try it on me", the check, turning on and off, publishing changes, and undo.
- Results, "needs attention", the readers inside, and adding readers.
- Repairing a form, and the public page where a visitor confirms a form request.

## Before launch

1. Follow "Rollout" in [backend.md](backend.md). The switches are variables of the API, off by default, and changing one needs a restart. On AWS they are settings in `infra/cdk.json`, listed in [infra/README.md](../infra/README.md#automations).
2. Set `AUTOMATIONS_ADMISSION_ENABLED` and `AUTOMATIONS_DISPATCH_ENABLED` to `true` together. Until then the window says that turning on is not possible.
3. Build the web app with `NEXT_PUBLIC_AUTOMATIONS=api`. On AWS that is `automationsScreensEnabled`.
4. For automations that start with a form, set `AUTOMATIONS_FORM_CONFIRMATION_URL` to `https://<the app's address>/automations/confirm`, without a `#` (the AWS code already does). Open that address once: without a link it says "This link doesn't work". Then set `AUTOMATIONS_FORM_CONFIRMATION_ENABLED` to `true`. Without both, the form start cannot be picked.

When the app moves to another address, change `AUTOMATIONS_FORM_CONFIRMATION_URL` too. `WEB_ORIGIN` of the API has to allow that address.

## Not in this release

Clicks on the website as a start, checking whether links work, webhooks, dates other than the first signup anniversary, more than one start, A/B tests, checks with more than two ways, a reader's own time zone, making a tag in the builder, pictures of emails, and a list of earlier tests.

## Rules for saving

- An automation has one `revision` for its name, steps and emails. `useAutomationEdits` saves one change after another, each on top of the last answer.
- Saving an email gives its step a new `emailRevisionId`. `withSavedEmail` puts it in the steps, so the next save of the steps does not bring the older email back.
- After a `version_conflict` nothing is loaded by itself. The person presses "Get the newest version", and the words they typed in an email stay until they are saved.
- `toApiGraph` leaves out `stopsEmails` and a reader's own time zone. The API refuses the first and does not have the second.
- A new step gets an id that was never used, because results are kept by these ids.
- A number that is `null` shows as a dash.

## Test emails

- **These are real emails** as soon as the server has SES, even when the automation is off. Without SES a local server only logs them.
- A test uses what is saved. When the last change was not saved, sending is switched off.
- `email_not_ready` shows the problems on the steps, with "before you test it". Other refusals, such as `address_blocked` and `too_many_tests`, show the API's message in the window.
- The API has no list of tests, so the browser keeps the id of the last one for each person. "Try it on me" opens that test first. The API forgets a test seven days after it finished.
- The window asks every 2.5 seconds while an email is on its way, and stops when the next one is for later.
- `UNKNOWN` never counts as sent. An address that is not confirmed yet counts as somebody else's for the limits.

## Repairing a form

- When its form is removed, or its email field or box changes, the API turns the automation off. `attention` has the words, and `offReason` becomes `form_deleted` or `form_changed` for the list.
- "Repair form" shows when `allowedCommands` has `REPAIR_FORM` (`canRepairForm`). It turns the automation on again at once, without a check and without an undo. The window says this first.
- With other changes there is no `REPAIR_FORM`. The button is then "Pick the form" and opens the start. A 409 `unpublished_changes` leads there too, after loading the newest version.
- A form that is not live or that is part of signing up cannot be chosen. The box for the agreement is always the person's own choice.

## Confirming a form request

- `/automations/confirm` is where the email after a form leads. It works without signing in, and also when the Automations screens are hidden, because a visitor can still have a link.
- It shares `ContactEmailLink` with the links for website messages. It takes the token out of the address bar and the history as soon as the page runs, and keeps it in memory only.
- Loading the page sends nothing, because mail scanners open links. Only the button sends the token, without cookies and without a referrer. Search engines are told not to list the page.
- An invalid, used or expired link shows one message. The API does not say which it is, on purpose.

## Turning on and off

- Turning on needs a check first (`POST /:id/preflight`). Its `confirmationId` goes with the turn on. When the check is out of date (`needsNewCheck`), the window checks again and asks the person to look once more.
- When the server says `admissionEnabled` or `dispatchEnabled` is false, the window says so and turning on is not possible. This is read again right before turning on.
- The check does not open links. The window says how many were not checked and never says they work.
- The older welcome email is only asked about when it is on too. `REPLACE` turns it off, `BOTH` keeps it on. Turning the automation off later does not turn the older one back on.
- With earlier readers the API can answer 202. The window then follows the progress until they are all added.

## Publishing changes

- Changes to one that is on reach readers only after "Save changes". That checks with the intent `PUBLISH_CHANGES` and sends `POST /:id/changes`.
- New readers always get the change. Readers inside can get it only when nothing but the content of emails changed (`changeScopes.UNSENT_AND_NEW`), and only for emails they have not had yet. Otherwise the window says that they keep the older version.
- The API does not send the live steps or emails, so the window does not say what was changed.
- Undoing it also puts the steps and emails on the screen back to the older version.

## Undo

- Turning off, deleting and publishing can be undone for 30 seconds, only by the same person, and only with the token and `revision` of that same answer.
- The API gives the token once, so `automation-undo.ts` keeps it in memory. The bar stays on the list and in every automation, also on "Automation not found" after a delete. Reloading the page loses it.
- Every other change ends the undo, even a new name. `canUndo` compares the revision, and the bar is hidden while something is being saved.
- When a published change turned the older welcome email off, the undo does not turn it on again. The message says so.
- `undoWords` writes what came back and what did not. The API's `summary` is not shown.

## Results and "needs attention"

- A number that is `null` shows as a dash with its reason under it, such as "Nobody got it yet" or "Open tracking was off". `toResults` writes these.
- "Got it" counts what an inbox confirmed. When more emails were sent, "of 65 sent" is under it. A local server without SES never gets that confirmation.
- With a check in the steps, readers can finish without every email. The total then says "Got to the end".
- Removed emails stay at the end of the table. The tip about the least opened email comes from `weakestStep`.
- `attention.items` has ready sentences, also for an automation that turned itself off. They are above the tabs, and the list says "Needs your attention".

## Readers inside

- The list loads a hundred readers at a time with the cursor. "Show more" and every reload start from the first page again, because readers move on and leave in between.
- A reader has their own `revision`, which goes up by itself. After a conflict the list loads again and the person can try once more.
- The subject is the one that reader gets, with its placeholders. A check, a tag, or an email that goes out now shows the API's `waitingMessage`. The time is in the API's `timeZone`.
- "Send the next one now" shows only when `allowedActions` has `SEND_NEXT`.
- Who was taken out cannot be added by hand again. The window says so first.
- Adding readers needs a preview, which says who is skipped and why (`skipReason`). When something changed since then (`needsNewPreview`), the numbers load again and the person adds them once more. The progress is shown above the list until all of them are in. Leaving the tab does not stop it, but the progress is not shown again.
- Nobody can be added by hand when a failed payment starts the automation. This looks at the start that is live, not at the one that is being changed.

## Where the API and the screens differ

- There is no route to make a tag, so "New tag" is hidden.
- "Stop emailing them" at the end of "Win back quiet readers" is only in the samples. In the API the automation just ends, and the reader stays subscribed.
- The API has three ready-made emails, the screens have one for each start. "Use the ready-made one" saves the screens' text without a photo. Its button has no link yet, which the API asks for before it can be turned on.
- The API gives sent emails without a picture or an open rate, so these are left out.
- `GET /:id` tells that there is a live version, but not its steps or emails.
- A Member may not see the paid plans. The steps then say "a paid plan" without its name, and the choice of one plan is closed.

## Small wishes for the API

- `too_many_tests` tells people to send the test to themselves. That does not help someone whose own address is not confirmed yet, because it counts as somebody else's.
- `summary` after an undo is written for developers. The screens have their own words.
