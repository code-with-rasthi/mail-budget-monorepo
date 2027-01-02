# Shared demo article dataset

The fixture factory is `apps/web/src/content/demo/articles.ts`. Assets are served from `/demo-content/`. The website preview source adds nine optimized WebP covers in `public/demo-content/articles`. Reuse those URLs so readers can reuse cached covers across designs.

## Use it in the editor

Select **Posts → Content → Content source → Shared demo articles**. For Carousel, first select **Articles**, then choose the same content source. Latest/Featured/Manual selection, primary-category filters, order and article count use the existing query controls. To see all published demo articles, set the query count to 18; an archive's initial count/load-more settings still control how many of those are initially visible.

New website copies use the shared collection for sample article lists. Publication articles and the legacy placeholder source remain available. Switching the source uses the existing Puck field and history actions. Published sites show the publication's posts. The samples stay outside publication storage.

Clicking a shared demo card in a template preview opens its article under `/templates/{template}/articles/{slug}`. Draft previews can show the same content in a modal. Template previews are excluded from search indexing.

## Dataset

- 20 fictional articles: 18 published and 2 drafts excluded by published queries.
- 6 featured published articles, varied titles/subtitles/excerpts and reading times.
- 6 categories and 8 tags with stable IDs, names, slugs and descriptions.
- 4 fictional authors with names, bios, local initials avatars, and single/multiple-author examples.
- 4 clearly labelled cover placeholders: landscape 1200×800, square 1000×1000, portrait 800×1000 and wide 1600×900.
- Image alt text/dimensions, stable article IDs/slugs, publication/update timestamps, language, email subject/preheader, sample body and a `demo: true` marker.
- Free/premium sample metadata for visual development; it does not implement access restrictions or paid subscriptions.

`category` remains the primary display/query category for compatibility. `categories` contains the complete category list, including secondary categories on some records. Tags and secondary-category controls are data for the upcoming card builder; the existing query UI still filters the primary category. Reading times are sample values rather than automatically calculated estimates.

## Use it in another template

Set `dataSource: "shared-demo"` on Posts blocks and set both `source: "posts"` and `dataSource: "shared-demo"` on article carousels. Use the existing query settings for featured articles, categories and ordering. Register the design in `apps/web/src/puck/website/templates/preview-routes.tsx` using `standardPreview` so its pages and article URLs use the shared route.

In a Posts block, **Archive grid (3 columns)** keeps search, filters, and Load more. Keep **Load more** on, or show every post at first, so readers can reach them all. Leave the category empty in a template, because a publication may not have that category. Choose **Image with text overlay** to keep the title visible on the photo.

Newsletter starters can reuse email-compatible images already in the repository. Register any new sample text and image URLs in `sample-phrases.ts`. The sample-content tests cover every newsletter in `template-defaults.ts`.

Publishing a website also warns about sample content. Register a website template's sample text and image URLs in the same file: `SAMPLE_WEBSITE_PHRASES` for longer text, `SAMPLE_LABELS` for text of up to five words, and `SAMPLE_WEBSITE_IMAGES` for images. The sample-content tests cover every website in the API catalog. Text that suits any publication, such as “View all articles”, goes in `READY_ON_WEBSITES` in `sample-content.test.mjs` instead.

Large template photos have WebP copies in `public/template-images`. Website blocks select those copies at render time. Keep the original PNG or JPEG URL in the saved document and in email layouts. In an Image block, choose **Load with page** for a lead photo when it should load immediately. A section's background photo loads when the section comes near the screen.

After a production build, run `pnpm --filter @mail-budget/web test:previews` to verify that the preview HTML contains its page content.

Keep fixture data outside customer storage. The old content library and Cloudline fixtures remain available for existing drafts. Backend integration should supply real publication-owned articles and taxonomy through the provider boundary; it must not seed these examples into customer publications automatically.
