# Shared newsletter and article content

Backend developers: see [Backend implementation handoff](backend.md) for the planned publication/member/author model, API contracts and publishing/email jobs.

## Article header and authors

The default article layout now contains editable Puck blocks for breadcrumbs, title, excerpt, authors/avatars/date, sharing, cover and body. The responsive byline row places authors on the left and share links on the right. Each widget has relevant inspector properties; breadcrumbs/category/title, profile images/date/reading time and individual social networks can be toggled. The original combined Article metadata block remains available for existing layouts.

In the newsletter editor, select a post in the left list to open Post settings. Under **Authors**, use **Manage authors** to create/edit a display name, profile image URL and bio. Then choose profiles with **Add an author**; the up arrow changes their order and × removes a byline. At least one author is required to publish. Empty/broken image URLs display initials. Profiles and ordered post references persist on this browser; creating profiles does not create authenticated users or grant permissions.

Website preview and locally published articles resolve current publication profiles. Published/prepared email content keeps author snapshots so later profile edits do not rewrite captured email content. Select authors before publishing to update that snapshot. Existing legacy author strings migrate additively, preserving the article body and layouts. Only the untouched old article layout is upgraded automatically; customized article layouts are retained.

Review the source default layout at `/templates/cloudline/articles/dummy-article-1`, or preview an edited post with **Preview website**. Share buttons use the article URL, not the editor URL. Production public URLs/SEO, member invitations and role enforcement remain backend work.

Open `/content`, or choose **Newsletter** at the bottom of the website editor. Both open the themed Publinn newsletter workspace: shared navigation rail, collapsible left panel, layers, central canvas and relevant controls on the right. One article record supplies the website and email main body. This remains a local authoring prototype without API delivery.

## Try the flow

1. Click **New post** or the plus beside Posts. Choose **Blank newsletter**, **Default templates** or **My templates**. The existing Weekly Letter is the first default design. Additional default designs can be added to `template-defaults.ts` when supplied.
2. Each post receives an independent body and email-layout copy. Write on the **Content** canvas and use the inline formatting toolbar. Heading, image, button, divider, container and two-column elements are available. Relevant controls use the same themed inspector as the website editor. Selecting a container/column changes the insertion destination; other blocks insert after the selection.
3. Use **Email layout** to edit that post's header, shared-body placement and footer. Select the post in the left list to edit title, slug, author, category, cover image, excerpt, date and reading time on the right. Subject and preview text sit above Layers. The preview icon opens email output; **Preview website** is in Post settings. Both use the draft body, with desktop/phone previews available.
4. Click **Publish locally** or **Update locally**. **Open published article** opens `/articles/[slug]`. Refresh to check persistence.
5. Change the body without clicking Update locally. Draft previews show the change; the published article retains the last published content.

Article drafts, copied email layouts, My templates and the selected document save under `budgetly:content:flywill:v1`. Switching records or refreshing retains their authored data. Undo/Redo history is kept separately per document and Content/Email layout pane during the session. Another tab changing the library pauses editing until refresh so a mounted editor cannot overwrite newer content. Storage failures keep an in-memory draft available through **Download draft**; invalid stored data is retained. Local limits are 200 posts, 100 saved templates, 400 body blocks and eight nesting levels.

## Default templates and My templates

**Templates** in the left rail opens the same library as New post. Use a default directly for a new post, or choose **Customize**, name an independent copy, and edit it under My templates. **Save as template** captures the current post's body and email layout as a reusable template. It does not change the original post or shipped defaults.

**Edit** opens a saved template's working draft. Draft edits autosave across refresh; **Save template** explicitly commits the reusable version. New posts start from that saved version. Previously created posts and sent/prepared email payloads retain their own copied data. Harmless Puck metadata such as generated root IDs does not create a Draft changes indicator.

The existing workspace newsletter design is imported once into My templates without overwriting its original document or any article. Its old story blocks become editable shared-body blocks; header/footer remain in the email layout. An existing Newsletter body block uses the current sample body as its initial editable content. Library cards use lightweight layout illustrations; clicking their preview opens the actual rendered email.

### Sample text and the publish warning

Most default email templates ship with instructions ("Your main story headline goes here") instead of finished stories, so nobody mistakes them for real content. Veeera and Journia come with finished sample stories, which the warnings below recognise. Avenue, Forma, Logoipsum, The Daily Edit and Veeera still use a banner image with the template's name in it, because an email header cannot show the publication's own logo yet.

Before a post is published, from the editor or from the Posts list, `publishWarning` in `src/content/sample-content.ts` looks for sample content on the website, and before the Send window opens `sendWarning` also checks the email. They look for what was never changed: title, excerpt, email subject and preview text, body text and photos, links to `example.com`, and the email layout's banner, header, footer and social links. The writer sees a list, can go to each item, or can continue anyway. Publishing checks the title, excerpt, cover and body; sending also checks the email layout, subject and preview text. Test emails are never checked.

If the publication has no reply-to email, a post that is not emailed yet also shows a short note under "Where this post goes", in the Send window and in the post's details in the Posts list (`src/content/missing-reply-note.tsx`), with a link to the setting. It never blocks sending.

Detection compares each paragraph, list item and image with the exact samples in `src/content/sample-phrases.ts`, which also holds the samples of every older template version, because existing posts keep the text they started with. Texts of five words or fewer count only inside the template's own block (matched by its layer name). Section labels and lines that are fine to send as they are, such as "In brief", are not samples.

When you change a template's sample text, add the new text to `sample-phrases.ts` and keep the old. `sample-content.test.mjs` fails and lists anything missing. Then regenerate the API catalog with `UPDATE_CATALOG=1 pnpm vitest run src/templates/catalog.spec.ts` in `apps/api`.

## Website layout

Open **Editor → Website → Pages → Edit article template**. This edits one independent Puck layout, shared by this website's articles. Article title, metadata, cover and body are data-bound blocks. Their values come from the selected article, while sections/containers and shared header/footer provide the layout. Choose another article in the website preview dropdown to test the layout. The initial layout is a Cloudline foundation awaiting the article-page design reference.

The workspace adds an article template only when absent. Existing pages, email templates, shared parts and authored article layouts are retained. The source default stays independent of customer-local copies.

Home and archive cards open article detail views in website Preview. Publication article widgets use locally published publication records. The archive's **Dummy articles (placeholder)** source intentionally keeps its separate sample dataset; select **Content source → Publication articles** on its Posts widget to show locally published publication stories. Draft-only records stay out of both collections.

The read-only default template routes include `/templates/cloudline/articles/dummy-article-1`, with corresponding routes for the other fixture articles. These routes use code-defined content and layouts and never read customer-local storage. `/articles/[slug]` is a browser-local preview, not a server-published production route; it is marked noindex and reads only published local records. Header/footer page links within this local preview use the saved page documents.

## Email layout and rendering

The **Email layout** pane uses the existing newsletter registry. Its Newsletter body block displays the current post's shared content; edit that content in the Content pane. Only top-level Newsletter body placement is supported, with title/metadata visibility controls. Publishing requires exactly one body block and valid exported email output, including an unsubscribe footer. Download HTML remains available in email Preview.

Each post now carries its selected email layout snapshot. Later template edits cannot change its layout, and preparing delivery uses this snapshot. Older posts without a snapshot continue to use the original workspace layout until edited in the new interface. The shipped default is still Weekly Letter; a Cloudline-specific email design remains a separate template task.

`src/content/model.ts` defines the article record and channel-neutral body block document. `render.ts` rebuilds a limited rich-text vocabulary and validates URLs/styles. The web renderer uses responsive web layouts; the email renderer uses presentation tables, inline styles and the existing mobile column rules. The article page renders the saved body directly, rather than extracting content from email HTML. Relative body images/links resolve against an explicit website origin for email output. Current browser preview/export supplies the app origin; production sending must supply the publication's public origin and hosted assets.

`prepareArticleEmail` creates a detached article/template/HTML payload for a future sender. Later edits cannot alter that payload. Queue persistence, actual delivery, unsubscribe resolution, inbox compatibility testing, authentication, API fetching, server pagination and production SEO remain backend/delivery work. No new runtime dependencies were added.
