# Automations

Emails that send themselves when a reader does something. The screens are built; the API is being built separately. Until the two are connected, the screens work on sample data and are hidden from everyone.

## Turning the screens on

Build or start the web app with `NEXT_PUBLIC_AUTOMATIONS=demo`, then open **Automations** under **Email** in the menu. With any other value, or none, the menu entry is hidden and its pages say that they are not available yet. The value is read when the app is built.

Everything on these screens is sample data. It is kept in the browser's local storage for each publication. No button calls an automation route or sends an email. The dashed bar at the top of the list says so. From there you can also try a lost connection, a missing mailing address and an empty list, and start again with the first samples.

People need the `publication.update` permission.

## Where things are

| File in `apps/web/src/dashboard` | What it holds |
| --- | --- |
| `automations-api.ts` | Every function the screens call, with the API route for each one |
| `automation-demo.ts`, `automation-demo-runs.ts`, `automation-demo-seed.ts` | The sample answers |
| `automation-workflow.ts` | The steps of an automation in the API's shape, and the rules for changing them |
| `automation-words.ts` | Sentences, day labels, problems and changes in words |
| `automation-starters.ts`, `automation-emails.ts` | The ready-made goals, starts and emails |

The screens are in `apps/web/src/components/dashboard`, in the files that start with `automation`.

## Connecting the API

1. Replace the function bodies in `automations-api.ts` with calls to the routes named above them. The screens import nothing else, apart from the sample bar and `openSamples` in the list, the steps and the email builder.
2. Delete the three sample files, `SampleBar`, `openSamples`, `sampleNote` and the "Sample data" tag in the editor.
3. Change `automation-source.ts` so that the API decides whether the pages are shown.

What the API still needs is listed in `automations-api.ts` as "No route yet". Two things on the screens are not in the API's workflow: "Stop emailing them" at the end of "Win back quiet readers" (`stopsEmails` on an `END` step), and a reader's own time zone, which the API accepts but reports as not available.
