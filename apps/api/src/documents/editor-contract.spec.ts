// Contract test: everything the editor ships must pass the API's document
// checks, so saving an untouched default never fails. Loads the editor's
// own source from apps/web (pure data modules, no React).
import { editorModule } from './editor-source.js';
import { documentIssues } from './puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from './post-documents.js';
import { WEBSITE_SPEC } from './website-documents.js';

type Design = { body: unknown; email: unknown };
type ArticleRecord = { draft: { body: unknown; emailTemplate?: unknown } };
type Workspace = {
  pages: { path: string; data: unknown }[];
  parts: { header: unknown; footer: unknown };
  articleTemplate?: unknown;
};

const loadEditorDefaults = () =>
  Promise.all([
    editorModule<{ initialNewsletter: unknown }>('puck/newsletter/document.ts'),
    editorModule<{ defaultNewsletterTemplates: Design[] }>('content/template-defaults.ts'),
    editorModule<{
      createWelcomeDesign: (id: string, publicationName: string) => Design;
      welcomeStarters: { id: string }[];
    }>('content/welcome-email.ts'),
    editorModule<{ cloudlinePreviewLibrary: { records: ArticleRecord[] } }>('content/fixtures.ts'),
    editorModule<{ createDefaultWorkspace: () => Workspace }>('components/editor/workspace-defaults.ts'),
  ]);

describe('editor documents pass API validation', () => {
  let defaults: Awaited<ReturnType<typeof loadEditorDefaults>>;

  // Cold transforms of the web app belong to setup. The validation tests keep their usual deadline.
  beforeAll(async () => {
    defaults = await loadEditorDefaults();
  }, 60_000);

  it('the starter newsletter layout', () => {
    const { initialNewsletter } = defaults[0];
    expect(documentIssues(initialNewsletter, EMAIL_LAYOUT_SPEC)).toEqual([]);
  });

  it('every default newsletter template (body and email layout)', () => {
    const { defaultNewsletterTemplates } = defaults[1];
    expect(defaultNewsletterTemplates.length).toBeGreaterThan(0);
    for (const design of defaultNewsletterTemplates) {
      expect(documentIssues(design.body, BODY_SPEC)).toEqual([]);
      expect(documentIssues(design.email, EMAIL_LAYOUT_SPEC)).toEqual([]);
    }
  });

  it('the welcome email starters', () => {
    const { createWelcomeDesign, welcomeStarters } = defaults[2];
    for (const { id } of welcomeStarters) {
      const design = createWelcomeDesign(id, 'Sample Publication');
      expect(documentIssues(design.body, BODY_SPEC)).toEqual([]);
      expect(documentIssues(design.email, EMAIL_LAYOUT_SPEC)).toEqual([]);
    }
  });

  it('the sample article bodies', () => {
    const { cloudlinePreviewLibrary } = defaults[3];
    expect(cloudlinePreviewLibrary.records.length).toBeGreaterThan(0);
    for (const record of cloudlinePreviewLibrary.records) {
      expect(documentIssues(record.draft.body, BODY_SPEC)).toEqual([]);
      if (record.draft.emailTemplate) {
        expect(
          documentIssues(record.draft.emailTemplate, EMAIL_LAYOUT_SPEC),
        ).toEqual([]);
      }
    }
  });

  it('every page, part and the article layout of the default website', () => {
    const { createDefaultWorkspace } = defaults[4];
    const ws = createDefaultWorkspace();
    const docs: [string, unknown][] = [
      ...ws.pages.map((p) => [p.path, p.data] as [string, unknown]),
      ['header', ws.parts.header],
      ['footer', ws.parts.footer],
      ['article layout', ws.articleTemplate],
    ];
    for (const [name, doc] of docs) {
      expect({ name, issues: documentIssues(doc, WEBSITE_SPEC) }).toEqual({
        name,
        issues: [],
      });
    }
  });
});
