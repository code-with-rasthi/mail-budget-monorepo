// The catalog JSON is generated from the editor's own defaults in apps/web.
// When the editor changes a default, this fails; refresh it with
//   UPDATE_CATALOG=1 pnpm vitest run src/templates/catalog.spec.ts
// which bumps that entry's version (catalog versions are immutable).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { editorModule } from '../documents/editor-source.js';
import { CATALOG_DIR, type CatalogEntry } from './catalog.js';
import {
  sameDesign,
  saveProblems,
  type NewsletterDesign,
} from './template-design.js';

type EditorDefault = NewsletterDesign & { id: string; description: string };
const { defaultNewsletterTemplates } = await editorModule<{
  defaultNewsletterTemplates: EditorDefault[];
}>('content/template-defaults.ts');
const { blankNewsletterDesign } = await editorModule<{
  blankNewsletterDesign: () => NewsletterDesign;
}>('content/templates.ts');

const fromEditor: Omit<CatalogEntry, 'version'>[] = [
  ...defaultNewsletterTemplates.map((t) => ({
    key: t.id,
    kind: 'EMAIL' as const,
    name: t.name,
    description: t.description,
    design: { name: t.name, body: t.body, email: t.email },
  })),
  {
    key: 'blank',
    kind: 'EMAIL' as const,
    name: 'Blank',
    description: 'Just your header, the post and a footer.',
    design: blankNewsletterDesign(),
  },
];

describe('template catalog', () => {
  it.each(fromEditor.map((e) => [e.key, e] as const))(
    '%s matches the editor default',
    (key, entry) => {
      expect(saveProblems(entry.design)).toEqual([]);
      const file = join(CATALOG_DIR, `${key}.json`);
      const stored = existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as CatalogEntry)
        : null;
      const same =
        stored &&
        stored.name === entry.name &&
        stored.description === entry.description &&
        sameDesign(stored.design, entry.design);
      if (same) return;
      if (process.env.UPDATE_CATALOG) {
        const next: CatalogEntry = {
          ...entry,
          version: (stored?.version ?? 0) + 1,
        };
        writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
        return;
      }
      expect.fail(
        `prisma/catalog/${key}.json is out of date with the editor. Run UPDATE_CATALOG=1 pnpm vitest run src/templates/catalog.spec.ts`,
      );
    },
  );
});
