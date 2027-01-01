# Button controls

## The shared Button panel

A Button has the same panel on a website, in an email layout and in an article: **Button** (text and link), **Style** (Filled, Outline or Text, colours, size S/M/L, corners), **Typography**, **Size**, **Layout** (Margin), **Space inside** (four-sided padding) and **Border**. The code is `StyleInspector`; an article uses it through `BodyButtonInspector`.

- New buttons start from `NEW_BUTTON` in `puck/shared/button-presets.ts` everywhere. Corners go up to 120 on a website and 40 in emails and articles.
- Emails can't show button icons or hover effects, so only website buttons have them. The panel says so.
- **Margin** is the space around the button. **Space inside** is the padding inside it.
- An article keeps the button's look in `style.button`. Margin is the block's own `style.padding`, and the link, text and alignment stay in `href`, `label` and `style.align`. Don't add another top-level default for the button: the editor library fills those into old posts.
- Buttons saved without `style.button` keep their old HTML. Their first change in the panel saves the whole look they had, plus that change.
- A new article button has no link, and the panel asks for one. Without a link it is hidden on the website and opens the post in emails.

## Button on a website

1. Add or select a Button, then open **Content**. Choose **None** or one of ten icons: left/right/up/down/up-right arrows, chevron right, plus, check, mail and download. Edit the button label/link as usual. Existing arrow characters in saved labels remain text; remove the character manually when replacing it with an icon.
2. In **Style**, an icon selection reveals **Icon position**, **Icon size** (8–64px), **Icon spacing** (0–64px), and **Icon color**. Choose **Match text** or **Custom**. Reset restores the icon style defaults without removing the selected icon.
3. Use the existing background, typography, spacing and border controls for the normal state. Enable **Hover styling** to opt into separate background, text, border and icon colours, shadow and a transition from 0–2000ms. Each colour override is optional. A hover border colour uses the normal border width. Reset removes hover settings; disabling hover retains them for later reuse.

The whole button is the link on a website, border included. Keyboard focus shows a ring around it.

Icon and hover settings are shared across desktop, tablet and mobile. Common block styles retain their existing responsive controls. Hover appearance also applies to keyboard focus; touch devices do not receive sticky pointer-hover effects, and reduced-motion preferences remove the transition.

## Signup / Subscribe form

Select a Subscribe form and use **Content → Show signup icon**. Existing forms show their saved arrow/image by default. Hiding it keeps the image URL for reuse. Compact arrow-only forms show the submit label while the icon is hidden; an empty label falls back to “Subscribe”. Turning the icon on restores compact rendering.

Submit hover controls are in **Style**. An uploaded image/SVG keeps its native colours; the hover icon-colour override is offered only for the built-in text-arrow fallback. Website Button SVG icons support their own normal and hover colours.

## Drafts and verification

All fields are optional and edits go through Puck's existing document actions. Old documents are not rewritten. Browser saving, independent copies and Undo/Redo remain in place; in-memory history starts fresh on reload.

Regression tests cover safe icon IDs/styles, opt-in hover, invalid values, compact fallbacks, detached copies, stored documents and undo/redo snapshots. Live Incognito checks cover picker/history, custom appearance, hover preview, signup hide/show/history, compact fallback, all three device previews, email validation, local-only submit feedback and save/reload. No subscription is sent by this prototype.
