# Flywill section previews

These WebP thumbnails were captured from the actual Puck-rendered preset sections on 8 December 2026. They are gallery images; inserting a preset still copies its editable Puck data.

| Asset                 | Clean rendering route                |
| --------------------- | ------------------------------------ |
| hero.webp             | /templates/flywill/sections/hero     |
| latest-articles.webp  | /templates/flywill/sections/latest   |
| featured-stories.webp | /templates/flywill/sections/featured |
| ai-academy.webp       | /templates/flywill/sections/academy  |
| subscription-cta.webp | /templates/flywill/sections/cta      |

To refresh a thumbnail after changing its preset, open the corresponding clean route, wait for images/fonts to finish loading and capture only the section bounds. The rendering surface uses a 1120px layout, disables entrance motion/autoplay and removes placement-only top overlap. It has no editor controls and hides the development badge. Convert the capture to WebP at quality 85, up to 960px wide without enlargement. Keep the filename so the section catalog continues to resolve it. Do not capture a user's edited workspace.

The thumbnails ship with the default template assets. No database or screenshot-generation service is required for this local library. Capture navigation and the gray page surround are excluded from the image files.
