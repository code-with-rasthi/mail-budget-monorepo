# Website button controls

These controls belong to the website editor. Existing newsletter/email buttons are unchanged.

## Button

1. Add or select a Button, then open **Content**. Choose **None** or one of ten icons: left/right/up/down/up-right arrows, chevron right, plus, check, mail and download. Edit the button label/link as usual. Existing arrow characters in saved labels remain text; remove the character manually when replacing it with an icon.
2. In **Style**, an icon selection reveals **Icon position**, **Icon size** (8–64px), **Icon spacing** (0–64px), and **Icon colour**. Choose **Match text** or **Custom**. Reset restores the icon style defaults without removing the selected icon.
3. Use the existing background, typography, spacing and border controls for the normal state. Enable **Hover styling** to opt into separate background, text, border and icon colours, shadow and a transition from 0–2000ms. Each colour override is optional. A hover border colour uses the normal border width. Reset removes hover settings; disabling hover retains them for later reuse.

The whole button is the link on a website, border included. Keyboard focus shows a ring around it.

Icon and hover settings are shared across desktop, tablet and mobile. Common block styles retain their existing responsive controls. Hover appearance also applies to keyboard focus; touch devices do not receive sticky pointer-hover effects, and reduced-motion preferences remove the transition.

## Signup / Subscribe form

Select a Subscribe form and use **Content → Show signup icon**. Existing forms show their saved arrow/image by default. Hiding it keeps the image URL for reuse. Compact arrow-only forms show the submit label while the icon is hidden; an empty label falls back to “Subscribe”. Turning the icon on restores compact rendering.

Submit hover controls are in **Style**. An uploaded image/SVG keeps its native colours; the hover icon-colour override is offered only for the built-in text-arrow fallback. Website Button SVG icons support their own normal and hover colours.

## Drafts and verification

All fields are optional and edits go through Puck's existing document actions. Old documents are not rewritten. Browser saving, independent copies and Undo/Redo remain in place; in-memory history starts fresh on reload.

Regression tests cover safe icon IDs/styles, opt-in hover, invalid values, compact fallbacks, detached copies, stored documents and undo/redo snapshots. Live Incognito checks cover picker/history, custom appearance, hover preview, signup hide/show/history, compact fallback, all three device previews, email validation, local-only submit feedback and save/reload. No subscription is sent by this prototype.
