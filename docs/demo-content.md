# Shared demo article dataset

The template-independent fixture factory is `apps/web/src/content/demo/articles.ts`. Its assets live in `apps/web/public/demo-content/articles` and `authors`, served at `/demo-content/**`. There are no remote image dependencies or Cloudline imports.

## Use it in the editor

Select **Posts → Content → Content source → Shared demo articles**. For Carousel, first select **Articles**, then choose the same content source. Latest/Featured/Manual selection, primary-category filters, order and article count use the existing query controls. To see all published demo articles, set the query count to 18; an archive's initial count/load-more settings still control how many of those are initially visible.

This is an opt-in source. Publication articles and the legacy placeholder source keep their existing behavior. No saved page, article draft, published snapshot, localStorage key or default template is replaced. Switching the source uses the existing Puck field/history actions. Existing carousels without a source setting continue using publication articles.

In website preview, clicking a shared demo card opens its fictional article and body in a local modal, including excerpt, categories and tags. Demo links are local anchors and do not publish article routes. Ordinary cards retain their existing routing.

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

```ts
import { createDemoArticleDataset } from "@/content/demo/articles";

const demo = createDemoArticleDataset("preview-publication");
// demo.articles, demo.authors, demo.categories, demo.tags
```

Every call returns detached data, including nested author/taxonomy objects and body blocks. The default publication identity is `demo-publication`. The editor source adapter supplies the active preview publication ID so the existing publication-scoped query contract works. Templates can set Posts `dataSource: "demo"` or Carousel `source: "posts", dataSource: "demo"` in their starter definitions.

Keep fixture data outside customer storage. The old content library and Cloudline fixtures remain available for existing drafts. Backend integration should supply real publication-owned articles and taxonomy through the provider boundary; it must not seed these examples into customer publications automatically.
