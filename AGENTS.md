# Team rules

For everyone working on Publinn, and for every AI coding tool. Each app adds its own rules: [apps/api/AGENTS.md](apps/api/AGENTS.md), [apps/web/AGENTS.md](apps/web/AGENTS.md). Setup is in [README.md](README.md), deploying in [infra/README.md](infra/README.md).

## Branches

- Start every branch from the latest `develop`, and open the pull request into `develop`.
- `prod` is what customers use. Only the lead merges into it, and only the lead decides when to deploy. Merging does not deploy.
- Never push straight to `develop` or `prod`, and never force-push them.
- Name branches `feature/…`, `fix/…` or `chore/…`.
- An urgent fix may start from `prod`, with the lead's OK. Right after it lands, the lead merges `prod` back into `develop`, so `develop` always contains everything in `prod`.

## Before you start

- Tell the team which feature and which screens you are taking. Two people don't work on the same screen at once.
- Look for existing code first. Extend the component, service or endpoint that is there instead of making a second version.
- Need a new library or a change to shared structure? Ask the lead first.

## Pull requests

- One feature or fix per pull request. Aim for under 500 changed lines, not counting tests and generated files. Split bigger work into steps that each work on their own.
- Fill in the template: what changed, how you tested it, screenshots for anything visible.
- Bring your branch up to date with `develop` and resolve conflicts yourself. When a conflict is in someone else's code, ask them; never drop their work to make it merge.
- If the API and the screens are in separate pull requests, link them and say which goes first.

## Code

- Follow the style of the file you are in. Don't reformat or rename things your change doesn't need.
- **API:** every route under a publication needs `@RequirePermission(...)`, and its row in `test/roles.e2e-spec.ts`. Always filter by `publicationId`. Validate input with a Zod schema, and throw errors with `apiError(...)`.
- **Web:** call the API through `src/lib/api.ts`. Reuse `src/components/dashboard/ui.tsx` and the design's existing colours and spacing. Check permissions with `can(...)` from `src/dashboard/access.ts`. Handle loading, empty and error states, and check phone width.
- Sample data must never look real or trigger a real action, such as sending an email.
- Text people see is short, plain English.

## Template system

Follow the [shared demo and template guide](docs/demo-content.md) when adding or changing a website or newsletter template.

- Build designs from existing editable blocks and defaults. Keep the header, footer, and article layout as shared website parts. Include the existing Account widget in the header and preserve the shared rules for showing Subscribe. Use the Posts layout and card appearance controls for archive grids and image overlays. Keep template CSS independent of generated class names and accessibility labels.
- Register websites in `apps/web/src/puck/website/templates/registry.ts` and use a lazy `standardPreview` entry in `preview-routes.tsx`. Keep the shared `/templates/{template}` and `/templates/{template}/articles/{slug}` routes. The initial HTML must contain the page or article content. Preserve existing preview URLs that saved content still uses.
- Use `dataSource: "shared-demo"` for sample Posts. For article carousels, also set `source: "posts"`. Reuse each shared article's title, authors, cover URL, and body on its preview page. Set layout, order, typography, and cropping through the template. Published sites use publication-owned posts. Keep demo records out of publication storage.
- Reuse shared cover URLs and existing email-compatible images where they fit. Size photos for where they render and give informative images descriptive alt text. Put optimized website photo copies in `apps/web/public/template-images` and map them in `apps/web/src/lib/template-images.ts`. Keep JPEG or PNG for email. Lazy-load below-the-fold photos and load the lead photo with the page.
- Register newsletter starters in `apps/web/src/content/template-defaults.ts`. Use the shared newsletter blocks and renderer. The actual post title should appear once in the issue, and the footer should include the unsubscribe link. Register new sample text and image URLs in `apps/web/src/content/sample-phrases.ts` so the existing publish and send warnings can identify them.
- Generate the API catalog from the editor defaults. Set `UPDATE_CATALOG=1` and run `pnpm --filter @mail-budget/api exec vitest run src/templates/catalog.spec.ts -t <template-key>`. Commit the affected JSON files under `apps/api/prisma/catalog`. Let the generator advance versions and keep existing template keys stable so saved copies stay usable.
- In addition to the checks under **Done means**, run `pnpm --filter @mail-budget/web test:previews` after the production build. Add coverage for each new website's home and demo article preview, independent editable copies, and API catalog application. For newsletter starters, verify the rendered title, footer, and sample warnings. Check the relevant previews and editor flows at desktop and phone widths and include screenshots for visible changes.

## Database

- Change `schema.prisma`, then run `pnpm --filter @mail-budget/api db:migrate`. Commit the migration with the code.
- Never edit or delete a migration that is already in `develop` or `prod`. Add a new one.
- The database is updated before the new version starts, so the running version must keep working: add columns and tables, with defaults. Removing or renaming takes two releases. Tell the lead first.

## Safety

- Never commit `.env` files, passwords, tokens or customer data. Add new settings to `.env.example` with a safe value, and tell the lead so they can be set in AWS.
- Nobody but the lead changes AWS, Cloudflare, domains or the live database.
- AI tools: don't merge, deploy, delete data or email real people unless the person you work for asks for exactly that.

## Done means

Run these before asking for a review. GitHub runs the same checks.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @mail-budget/api test:e2e   # needs `docker compose up -d`
pnpm build
```

- New behaviour has a test, and a fixed bug has a test that failed before the fix.
- You tried it in the browser yourself.
- Docs that your change made wrong are updated.
