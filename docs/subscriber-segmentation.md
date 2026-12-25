# Segments frontend handoff

**Subscribers → Segments** opens the saved segments list. **New segment** opens the chooser, and its **Segments** back link and **Cancel** return to the list.

## Sample mode

Segments uses the API unless the web app is built with `NEXT_PUBLIC_SEGMENTS_DATA_SOURCE=demo`, which shows browser-local sample data instead. The reader list comes from the dashboard’s existing dummy subscriber generator. The sample adapter adds deterministic clicks and locations so engagement and country rules can be tried. The editor labels its counts **Sample data**. Saving, deleting, tagging, importing and exporting a sample segment affect only the local sample data for that publication. The ordinary Subscribers page, sign-in, and existing post editor continue to use the application's shared API. Sample campaign audiences are stored in the browser and are never queued or sent: the Send window and the editor refuse to send or schedule in sample mode.

Existing CSVs on disk or in a database are separate from frontend sample data. A Manual segment can import a CSV or pasted addresses into the browser demo. Imports provide subscriber details. Engagement figures need measured send and engagement events in API mode.

## Figma decisions

| Design feedback | App behavior |
| --- | --- |
| [Deleted segment](https://www.figma.com/file/7PzoWif5VQPymb0jLMJUhJ#2056419531) | An orange banner appears above the list and confirms that the readers remain in the publication. |
| [Export finished](https://www.figma.com/file/7PzoWif5VQPymb0jLMJUhJ#2056412927) | The CSV downloads automatically. The success banner shows the filename and has a close button. |
| [Edit label](https://www.figma.com/file/7PzoWif5VQPymb0jLMJUhJ#2056393132) | The detail page and row menu use **Edit**. |
| [No subscribers](https://www.figma.com/file/7PzoWif5VQPymb0jLMJUhJ#2056383846) | **New segment** opens the **Add readers first** prompt when the current data source returns zero readers. It offers CSV import and pasted email entry. **Add segment anyway** opens the full-page chooser. |
| [Use the default editor](https://www.figma.com/file/7PzoWif5VQPymb0jLMJUhJ#2056409577) | Both draft choices open the existing editor with the audience selected. The final review uses the same count and audience controls. |

The review checks rendered links and image descriptions locally and shows the subject and preview text. Sending, scheduling and test emails use the API. A sample audience can be reviewed and edited, but not emailed.

## API mode

No setting is needed. The clients use the existing `NEXT_PUBLIC_API_URL` and authenticated `/v1` transport. `NEXT_PUBLIC_SEGMENTS_DATA_SOURCE` is read when the web app is built, so changing it needs a rebuild. It applies to segments, segment CSV transfers, and campaign targeting together. The browser sample state is separate from API records.

The following table uses paths relative to `/v1/publications/:publicationId`. The TypeScript client types in `apps/web/src/dashboard/segments-api.ts`, `subscriber-transfers-api.ts`, and `posts-api.ts` define the request and response shapes.

| Path | Expected contract |
| --- | --- |
| `GET /segments`, `POST /segments` | List and create publication-scoped Dynamic, Static or Manual segments. |
| `GET /segments/options` | Supply segment rule options scoped to the publication. |
| `POST /segments/preview?after=…&limit=…&detail=…` | Accept the rule definition and return total, matches, measured count, reader sample, and next cursor. `detail=readers` returns the sample with the columns of `GET /segments/:id/members`. `detail=full` also returns `openRate`, `clickRate` and `allReaders`, measured as for a saved segment. |
| `GET /segments/:id`, `PATCH /segments/:id`, `DELETE /segments/:id` | Overview, version-checked edit, and segment deletion. |
| `GET /segments/:id/members?q=…&after=…` | Searchable, paginated membership. |
| `POST /segments/:id/recalculate`, `/duplicate`, `/bulk` | Segment refresh, copy, tagging, unsubscribe and subscriber removal. |
| `POST /subscriber-transfers/inspect`, `/preview`, `/:previewId/commit`, `/export` | Reuse the existing CSV flow. Segment preview, commit and export carry `segmentId`. Exports can carry `segmentColumns`. |
| `GET /posts/audience/segments`, `POST /posts/audience/preview` | Options and eligible recipient count using the same selection rules as `POST /posts/:id/send`. |
| `POST /posts`, `PATCH /posts/:id` | Accept and return `emailAudience`, `emailIncludeSegments`, and `emailExcludeSegments` as applicable. |

An empty profile detail (country, name, region and so on) counts as not matching: “is not” rules and “Match no rules” include readers without it. Unknown email activity is different: those readers are left out either way. Saved Dynamic segments follow this from their next recalculation.

A replacement backend should enforce publication access, import consent and permanent suppression. A Static segment stores a match snapshot. Dynamic segments can recalculate and record membership transitions. Campaign previews and dispatch should share audience eligibility and apply send-time unsubscribe and suppression checks. The separate SES/SNS handoff describes the planned delivery correlation and engagement ingestion.

