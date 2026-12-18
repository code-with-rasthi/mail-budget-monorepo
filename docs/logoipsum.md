# Logoipsum

This milestone provides the global header, Home hero and global footer. The other Home sections and page designs will be built next. Cloudline and existing customer drafts remain available.

## Review and edit

- The default preview at `http://localhost:3000/templates/logoipsum` displays the bundled design at the browser's current width, independently of saved customer copies. The sample article's **Preview email** button appears below the page.
- Editable copy: open `/editor`, choose **Templates → Default templates → Logoipsum → Create website copy**, and name the website. The current website is archived under Your websites before the new copy is activated.
- **Edit global header / Edit global footer** edits the shared design for that website. Page settings → Show header / Show footer controls inclusion on a specific page.
- The hero is a normal Section with a background image and nested Button, Container, Heading, Subscribe form, Text and Formatted text blocks. Its inset card, spacing, image crop and device overrides remain editable.
- The combined footer contains native sections/containers, three individually editable Image blocks, text, menus, signup and linked logos for the social profiles. The social icon SVGs use square canvases to preserve circular borders.

The signup forms use the new **Show signup icon** toggle set to off. They validate email locally and report that no subscription was saved. Sending/subscriber integration is not implemented by this template.

## Structure and assets

Template data is under `apps/web/src/puck/website/templates/logoipsum`:

- `blocks.ts`: complete native block props; no custom rendering component.
- `document.ts`: shared parts, hero, Home, blank layout and neutral article foundation.
- `template.ts`: registry definition, presets, asset catalog and insertion defaults.
- `view.tsx` / `view.module.css` render the standalone preview and its notices.

Original supplied images are copied into `apps/web/public/templates/logoipsum`:

| Path                             | Source                                                        |
| -------------------------------- | ------------------------------------------------------------- |
| `brand/logo.svg`                 | Original `logoipsum.svg`                                      |
| `brand/logo-light.svg`           | White variant of the original vector                          |
| `hero/architecture.png`          | `hero-logoipsum.png`                                          |
| `footer/editorial-magazine.png`  | `footer-img-1.png`                                            |
| `footer/reader-by-window.png`    | `footer-img-2.png`                                            |
| `footer/coffee-and-magazine.png` | `footer-img-3.png`                                            |
| `icons/*.svg`                    | White variants of the bundled social icons                    |
| `previews/hero.svg`              | Self-contained preset thumbnail using the original hero image |

Template copies reference these shared URLs; they do not duplicate image binaries into browser storage or a database. Customer media uploads can replace individual URLs later. Source template updates do not overwrite owned website copies.

## Scope and verification

Only Home is provisioned so far. Header/footer links name future pages, and the default preview intercepts unfinished destinations with a notice. Those pages, the final article layout and editable post-card work are subsequent milestones. Contact details are editable sample values. The original SVG wordmark can be replaced through the Logo element.

Automated tests exercise the real template's schema, renderable styles, independent copies/IDs, navigation binding, responsive data, local assets and storage/history snapshots. Live review covered desktop/tablet/mobile presentation and the Subscribe anchor. A private-window closure interrupted the final browser copy-edit check; that check remains separate from the automated copy/persistence coverage. Existing normal-browser drafts were not edited.
