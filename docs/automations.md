# Automations

Emails that send themselves when a reader does something. The screens and the API are both built. Making, changing, testing, turning on and turning off automations is connected. Publishing changes, results and readers are not connected yet, so the screens stay hidden from everyone.

## Turning the screens on

`NEXT_PUBLIC_AUTOMATIONS` decides what the screens do. The value is read when the web app is built or started.

| Value | What happens |
| --- | --- |
| empty, or anything else | The menu entry is hidden and the pages say that they are not available yet. Use this for customers |
| `demo` | Sample data, kept in the browser's local storage for each publication. No automation route is called and no email is sent |
| `api` | The real API. What is not connected yet is switched off on the screens, and its functions fail instead of answering with sample data |

Open **Automations** under **Email** in the menu. People need the `publication.update` permission. In `demo`, the dashed bar at the top of the list lets you try a lost connection, a missing mailing address and an empty list, and start again with the first samples.

## Where things are

| File in `apps/web/src/dashboard` | What it holds |
| --- | --- |
| `automations-api.ts` | Every function the screens call, with its API route. It picks the API or the samples |
| `automation-live.ts` | The calls to the API |
| `automation-mapping.ts` | What the API answers, and how that becomes what the screens show |
| `automation-requests.ts` | One `Idempotency-Key` for each click, sent again when the API is busy or the answer got lost |
| `automation-last-test.ts` | The id of the last test of each automation, kept in the browser |
| `automation-demo.ts`, `automation-demo-runs.ts`, `automation-demo-seed.ts` | The sample answers |
| `automation-workflow.ts` | The steps of an automation in the API's shape, and the rules for changing them |
| `automation-words.ts` | Sentences, day labels, problems and changes in words |
| `automation-starters.ts`, `automation-emails.ts` | The ready-made goals, starts and emails |

The screens are in `apps/web/src/components/dashboard`, in the files that start with `automation`.

## What is connected

| Connected | Not connected yet |
| --- | --- |
| List and its totals, make, rename, copy | Delete, and its undo |
| Which goals and starts can be picked now | |
| Check before turning on, turn on, turn off and its undo | |
| "Try it on me" test emails and their progress | |
| Steps: add, change, remove, undo a removal | |
| Choices of forms, segments, plans, tags and links | Publish changes to one that is on |
| Emails: open, change, copy a sent or ready-made one | Results, "needs attention", readers inside, adding readers |
| | The confirmation page for the form start |

To connect the next one: write its call in `automation-live.ts`, use it in `automations-api.ts` instead of `sample(…)`, and take away the `automationsConnected` check that switches it off on the screen.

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

## Turning on and off

- Turning on needs a check first (`POST /:id/preflight`). Its `confirmationId` goes with the turn on. When the check is out of date (`needsNewCheck`), the window checks again and asks the person to look once more.
- When the server says `admissionEnabled` or `dispatchEnabled` is false, the window says so and turning on is not possible. This is read again right before turning on.
- The check does not open links. The window says how many were not checked and never says they work.
- The older welcome email is only asked about when it is on too. `REPLACE` turns it off, `BOTH` keeps it on. Turning the automation off later does not turn the older one back on.
- With earlier readers the API can answer 202. The window then follows the progress until they are all added.
- Undo after turning off works for 30 seconds, and only with the `revision` of that same answer.
- Changes made while it is on do not reach readers yet. Publishing them is not connected, so the screen says to turn it off and on again.

## Where the API and the screens differ

- There is no route to make a tag, so "New tag" is hidden.
- "Stop emailing them" at the end of "Win back quiet readers" is only in the samples. In the API the automation just ends, and the reader stays subscribed.
- The API has three ready-made emails, the screens have one for each start. "Use the ready-made one" saves the screens' text without a photo. Its button has no link yet, which the API asks for before it can be turned on.
- The API gives sent emails without a picture or an open rate, so these are left out.
- `GET /:id` tells that there is a live version, but not its steps or emails. The words for "You changed …" need another source before publishing changes is connected.
- A member may not see the paid plans. The steps then say "a paid plan" without its name.
