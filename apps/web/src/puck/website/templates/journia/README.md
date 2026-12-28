# Journia — Template 8

Source: the user's Template 8 in [Publinn on Figma](https://www.figma.com/design/7PzoWif5VQPymb0jLMJUhJ/Publinn?node-id=908-24058).

Preview at `/templates/journia`. In the local editor, open **Templates → Website templates → Journia → Create website copy**. The copy has its own pages, shared header, footer, and article layout. Copies are saved in the browser; the API catalog also supports applying Journia to a publication through the normal website workflow.

The saved pages are Home, Newsletter, About, Advertise, Contact, Privacy Policy, and Terms & Conditions. Contact completes the navigation shown in the design. Article pages use the current article's title, cover, metadata, and body. Template previews show fictional shared articles and a sample issue.

All sections use existing builder components: Section, Container, Heading, Text, Image, Logo, Button, Menu, Posts, SubscribeForm, Form, and the article widgets. `blocks.ts` only assembles editable component data. There is no Journia widget or custom HTML section. Page Advanced CSS adapts the existing Posts cards to the landscape overlays and three-column archive. Search, category filtering, and Load more remain the existing archive controls. DM Sans uses the builder's installed font choices in place of Figma's Manrope.

Photos and icons are local in `public/templates/journia`. The separate **Journia Newsletter** starter is defined in `content/journia-newsletter.ts`, using the existing body and email components. It is available through the normal newsletter template catalog.

After changing template defaults, refresh only these generated catalog entries:

```powershell
$env:UPDATE_CATALOG = '1'
pnpm --filter @mail-budget/api exec vitest run src/templates/catalog.spec.ts -t journia
```

Relevant checks cover independent copies, existing block types, local image files, API catalog application and page saving, and creating a post with its own Journia newsletter layout. Generated catalog versions are immutable once shipped; the catalog check increments the changed entry's version.
