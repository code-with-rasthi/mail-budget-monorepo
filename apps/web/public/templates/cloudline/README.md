# Cloudline template assets

The supplied article, academy, cloud, plane and icon assets retain descriptive filenames and original PNG transparency/SVG vectors. The original brand wordmark has been replaced with a neutral demo logo.

- `brand/logo.svg` — neutral envelope mark and Your Publication wordmark
- `about/story-placeholder.svg` — editable story image placeholder
- `about/team-placeholder.svg` — team portrait placeholder, reused by the four member cards
- `icons/facebook.svg` — Vector.svg
- `icons/linkedin.svg` — Group (2).svg
- `icons/instagram.svg` — Group 1000003603.svg
- `icons/arrow-right.svg` — arrow-right.svg
- `decorations/paper-plane.png` — Frame 1618869208.png
- `decorations/clouds-right.png` — Frame 1618869181.png
- `decorations/clouds-left.png` — Frame 1618869180.png
- `decorations/cloud-small.png` — Frame 1618869182.png
- `academy/grok-bookmarks.png` — Group 1000003771.png
- `academy/chatgpt-voices.png` — Group 1000003770.png
- `articles/ambient-computing.png` — Rectangle 955766 (1).png
- `articles/microsoft-campus.png` — image 1.png
- `articles/qwen-max.png` — Rectangle 955767 (1).png
- `articles/ai-security.png` — Rectangle 955767.png
- `articles/nvidia-jensen-huang.png` — Rectangle 955766.png
- `articles/anthropic-claude.png` — Rectangle 955767 (2).png

References are centralized in `src/puck/website/templates/cloudline/assets.ts`.

Services uses code-native blue image placeholders in `services/`: `service-portrait.svg`, `service-card.svg` (shared by two cards), and `service-wide.svg`. Each editable service card contains exactly one image. Section library previews are in `previews/`.
The first academy thumbnail is a CSS placeholder because only two academy images were supplied. All three video URLs are demo links requested by the user.
