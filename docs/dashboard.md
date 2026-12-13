# Customer publication dashboard

The customer workspace starts at **/dashboard**, with every management screen under **/dashboard/**. The existing home page at **/** is unchanged and reserved for the future Budgetly marketing site.

## Routes and workflows

| Route                      | Purpose                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| /dashboard                 | Publication metrics, interactive growth chart, setup actions, template discovery, recent posts and activity   |
| /dashboard/posts           | Search, status filters, sorting, pagination, details, validated metadata forms, duplication and removal       |
| /dashboard/subscribers     | Search, status/plan filters, sorting, pagination, details, add/edit/remove and sample import preview          |
| /dashboard/media           | Image grid/list, search/type filter, sorting, pagination, details/alt text, local image selection and removal |
| /dashboard/website         | Selected demo design, website summary, Cloudline default page previews and editor access                      |
| /dashboard/web-templates   | Default/owned collections, search, concept previews, independent copies and local selection                   |
| /dashboard/email           | Sample editions, local schedule clearing, sender details, selected template and simulated test-send preview   |
| /dashboard/email-templates | Default/owned email designs, search, previews, duplication and local selection                                |
| /dashboard/domains         | Hostname validation, sample domain records, simulated verification/reset and removal                          |
| /dashboard/publications    | Owned-publication switcher, search and creation of an empty demo publication                                  |
| /dashboard/settings        | General details, branding preview, sample team roles/members and notification preferences                     |

## Boundaries

The scoped layout lives in apps/web/src/app/dashboard. Reusable controls, the responsive sidebar, dialogs, cards and feature screens live in src/components/dashboard. Typed fixtures, models, import validation and React context live in src/dashboard. Styling uses a dashboard CSS module; no editor or root stylesheet is changed. There are no new runtime dependencies.

Dashboard state lives only in its layout provider. Client navigation preserves it. Refreshing, opening a separate tab or leaving and re-entering the dashboard can reset it. No dashboard code reads or writes localStorage, editor storage, saved templates or draft documents. Records are scoped to the selected publication. Switching publications resets screen-level search/forms/dialogs. Your Publication begins with 12,480 synthetic contacts; Studio Notes has an independent smaller dataset. Analytics and historical growth are explicit sample fixtures; table mutations update applicable counts and averages in memory. The synthetic addresses use example.com.

The sidebar retains Main, Website, Email and Manage groupings from the references, with Media added to cover the requested asset workflow. All screen controls have accessible names and visible focus states. Native modal dialogs provide keyboard focus containment and Escape dismissal; the phone navigation is also a native dialog. Ctrl/Cmd+K opens workspace search.

## Editor links

- **/editor** opens the existing independent website workspace.
- **/content** opens the existing independent content/newsletter workspace and saved library.
- **/templates/cloudline**, **/about**, **/services**, **/newsletter**, and **/articles/dummy-article-1** under that template prefix preview source defaults.

Dashboard sample posts and owned template copies do not map to editor documents. The links intentionally supply no record identifiers or invented editor query parameters. Cloudline is the only complete website template connected to source preview routes. Fieldnotes, Studio and the dashboard email-card designs are concept previews; selecting or duplicating one changes only dashboard preferences. The real newsletter workspace continues to offer its existing supported template catalogue.

## Future backend connections

Use the publication-scoped contracts in [backend.md](backend.md). Add authentication/memberships and server authorization, then asynchronous repositories for posts, subscribers, assets, websites, templates, domains and analytics. Make publication ownership authoritative on every request; demo team roles do not implement security.

- Map dashboard records to stable editor document IDs through an explicit repository adapter, with draft/version conflict handling. Never silently import synthetic records into saved editor libraries.
- Store uploads in object storage with signed requests, type/size/dimension checks, references and server-owned metadata. This demo previews PNG/JPG/WebP/GIF files up to 10 MB in browser memory; it does not upload files or handle document uploads.
- Replace the sample import preview with parsed files, consent/duplicate validation and a scoped asynchronous import job. Duplicate checks currently normalize and compare addresses only within the selected audience.
- Replace Published/Scheduled sample statuses with distinct website publishing and email-campaign operations. Current forms change metadata only; schedule clearing does not cancel a real job.
- Connect verified sender identities, immutable send snapshots, suppression checks, delivery jobs and provider webhooks before enabling real sends. The test-send form is explicitly simulated.
- Obtain DNS records and ownership/SSL results from the selected hosting provider. Demo verification never queries DNS or changes hosting.
- Back notification preferences, invitations, role enforcement and real metrics with server services. The sample website address uses the reserved .example domain and is not hosted.

## Verification

Run the normal web lint, TypeScript and production build checks. The web test script includes the four dashboard import/fixture tests alongside the existing editor/content tests. See [status.md](status.md) for the checks completed during implementation and any visual-verification limitations.
