// Contract test: everything the editor ships must pass the API's document
// checks, so saving an untouched default never fails. Loads the editor's
// own source from apps/web (pure data modules, no React).
import { editorModule } from './editor-source.js';
import { documentIssues } from './puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from './post-documents.js';
import { WEBSITE_SPEC } from './website-documents.js';

type Design = { body: unknown; email: unknown };
type ArticleRecord = { draft: { body: unknown; emailTemplate?: unknown } };

describe('editor documents pass API validation', () => {
  it('the starter newsletter layout', async () => {
    const { initialNewsletter } = await editorModule<{
      initialNewsletter: unknown;
    }>('puck/newsletter/document.ts');
    expect(documentIssues(initialNewsletter, EMAIL_LAYOUT_SPEC)).toEqual([]);
  });

  it('every default newsletter template (body and email layout)', async () => {
    const { defaultNewsletterTemplates } = await editorModule<{
      defaultNewsletterTemplates: Design[];
    }>('content/template-defaults.ts');
    expect(defaultNewsletterTemplates.length).toBeGreaterThan(0);
    for (const design of defaultNewsletterTemplates) {
      expect(documentIssues(design.body, BODY_SPEC)).toEqual([]);
      expect(documentIssues(design.email, EMAIL_LAYOUT_SPEC)).toEqual([]);
    }
  });

  it('the welcome email starters', async () => {
    const { createWelcomeDesign, welcomeStarters } = await editorModule<{
      createWelcomeDesign: (id: string, publicationName: string) => Design;
      welcomeStarters: { id: string }[];
    }>('content/welcome-email.ts');
    for (const { id } of welcomeStarters) {
      const design = createWelcomeDesign(id, 'Sample Publication');
      expect(documentIssues(design.body, BODY_SPEC)).toEqual([]);
      expect(documentIssues(design.email, EMAIL_LAYOUT_SPEC)).toEqual([]);
    }
  });

  it('the sample article bodies', async () => {
    const { cloudlinePreviewLibrary } = await editorModule<{
      cloudlinePreviewLibrary: { records: ArticleRecord[] };
    }>('content/fixtures.ts');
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

  // This imports the complete website template catalog from the web app.
  // Allow its source transforms to finish on Windows before validating the documents.
  it('every page, part and the article layout of the default website', async () => {
    type Workspace = {
      pages: { path: string; data: unknown }[];
      parts: { header: unknown; footer: unknown };
      articleTemplate?: unknown;
    };
    const { createDefaultWorkspace } = await editorModule<{
      createDefaultWorkspace: () => Workspace;
    }>('components/editor/workspace-defaults.ts');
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
  }, 15_000);
});
