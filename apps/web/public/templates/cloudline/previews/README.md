# Cloudline section previews

Services adds lightweight SVG previews for `services-hero`, `services-cards`, `process`, `why-us` and `inquiry`. Their clean section routes use the same names under `/templates/cloudline/sections/`. They are schematic gallery thumbnails; inserting a preset copies the actual editable Puck data.

The four original WebP thumbnails were captured from the actual Puck-rendered preset sections on 8 December 2026. About hero, story, team and the rebranded subscription CTA use lightweight SVG gallery previews. Inserting any preset copies its editable Puck data.

| Asset                 | Clean rendering route                    |
| --------------------- | ---------------------------------------- |
| hero.webp             | /templates/cloudline/sections/hero       |
| latest-articles.webp  | /templates/cloudline/sections/latest     |
| featured-stories.webp | /templates/cloudline/sections/featured   |
| ai-academy.webp       | /templates/cloudline/sections/academy    |
| subscription-cta.svg  | /templates/cloudline/sections/cta        |
| about-hero.svg        | /templates/cloudline/sections/about-hero |
| story.svg             | /templates/cloudline/sections/story      |
| team.svg              | /templates/cloudline/sections/team       |

To refresh a thumbnail after changing its preset, open the corresponding clean route, wait for images/fonts to finish loading and capture only the section bounds. The rendering surface uses a 1120px layout, disables entrance motion/autoplay and removes placement-only top overlap. It has no editor controls and hides the development badge. Convert the capture to WebP at quality 85, up to 960px wide without enlargement. Keep the filename so the section catalog continues to resolve it. Do not capture a user's edited workspace.

The thumbnails ship with the default template assets. No database or screenshot-generation service is required for this local library. Capture navigation and the gray page surround are excluded from the image files.
