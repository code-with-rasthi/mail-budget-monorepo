// The catalog JSON is generated from the editor's own defaults in apps/web.
// When the editor changes a default, this fails; refresh it with
//   UPDATE_CATALOG=1 pnpm vitest run src/templates/catalog.spec.ts
// which bumps that entry's version (catalog versions are immutable).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { editorModule } from '../documents/editor-source.js';
import {
  documentIssues,
  type PuckDocument,
} from '../documents/puck-document.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';
import {
  CATALOG_DIR,
  catalogContent,
  type CatalogEntry,
  type WebsiteContent,
} from './catalog.js';
import {
  canonical,
  saveProblems,
  type NewsletterDesign,
} from './template-design.js';

type EditorDefault = NewsletterDesign & { id: string; description: string };
type Workspace = {
  instanceId?: string;
  pages: { id: string; name: string; path: string; data: PuckDocument }[];
  parts: { header: PuckDocument; footer: PuckDocument };
  articleTemplate: PuckDocument;
};

const { defaultNewsletterTemplates } = await editorModule<{
  defaultNewsletterTemplates: EditorDefault[];
}>('content/template-defaults.ts');
const { blankNewsletterDesign } = await editorModule<{
  blankNewsletterDesign: () => NewsletterDesign;
}>('content/templates.ts');
const { createTemplateWorkspace } = await editorModule<{
  createTemplateWorkspace: (id: string) => Workspace;
}>('components/editor/workspace-defaults.ts');
const { websiteTemplates } = await editorModule<{
  websiteTemplates: {
    list: () => { id: string; name: string; description: string }[];
  };
}>('puck/website/templates/registry.ts');

// backend.md: "Services HTML test" is a local QA page, not part of the template.
const QA_PAGES = new Set(['/services-html-test']);

function websiteFromEditor(id: string): WebsiteContent {
  // The editor prefixes page and block ids with a random per-copy instanceId;
  // the catalog needs the same ids on every run.
  const fresh = createTemplateWorkspace(id);
  const ws = fresh.instanceId
    ? (JSON.parse(
        JSON.stringify(fresh).replaceAll(`${fresh.instanceId}-`, `${id}-`),
      ) as Workspace)
    : fresh;
  return {
    pages: ws.pages
      .filter((p) => !QA_PAGES.has(p.path))
      .map((p) => ({ key: p.id, title: p.name, path: p.path, data: p.data })),
    parts: {
      header: ws.parts.header,
      footer: ws.parts.footer,
      articleLayout: ws.articleTemplate,
    },
  };
}

type Unversioned = CatalogEntry extends infer E
  ? E extends CatalogEntry
    ? Omit<E, 'version'>
    : never
  : never;

const fromEditor: Unversioned[] = [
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
  ...websiteTemplates.list().map(({ id, name, description }) => ({
    key: id,
    kind: 'WEB' as const,
    name,
    description,
    website: websiteFromEditor(id),
  })),
];

function problems(entry: Unversioned): unknown[] {
  if (entry.kind === 'EMAIL') return saveProblems(entry.design);
  const { pages, parts } = entry.website;
  return [
    ...pages.map((p) => p.data),
    parts.header,
    parts.footer,
    parts.articleLayout,
  ].flatMap((d) => documentIssues(d, WEBSITE_SPEC));
}

describe('template catalog', () => {
  it.each(fromEditor.map((e) => [e.key, e] as const))(
    '%s matches the editor default',
    (key, entry) => {
      expect(problems(entry)).toEqual([]);
      const file = join(CATALOG_DIR, `${key}.json`);
      const stored = existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as CatalogEntry)
        : null;
      const same =
        stored &&
        stored.kind === entry.kind &&
        stored.name === entry.name &&
        stored.description === entry.description &&
        canonical(catalogContent(stored)) ===
          canonical(catalogContent({ ...entry, version: 0 } as CatalogEntry)) &&
        (entry.kind !== 'EMAIL' ||
          stored.kind !== 'EMAIL' ||
          stored.design.name === entry.design.name);
      if (same) return;
      if (process.env.UPDATE_CATALOG) {
        const next = { ...entry, version: (stored?.version ?? 0) + 1 };
        writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
        return;
      }
      expect.fail(
        `prisma/catalog/${key}.json is out of date with the editor. Run UPDATE_CATALOG=1 pnpm vitest run src/templates/catalog.spec.ts`,
      );
    },
  );
});
