// Contract test: everything the editor ships must pass the API's document
// checks, so saving an untouched default never fails. Loads the editor's
// own source from apps/web (pure data modules, no React).
import { editorModule } from './editor-source.js';
import { documentIssues } from './puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from './post-documents.js';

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

  it('the sample article bodies', async () => {
    const { defaultContentLibrary } = await editorModule<{
      defaultContentLibrary: { records: ArticleRecord[] };
    }>('content/fixtures.ts');
    expect(defaultContentLibrary.records.length).toBeGreaterThan(0);
    for (const record of defaultContentLibrary.records) {
      expect(documentIssues(record.draft.body, BODY_SPEC)).toEqual([]);
      if (record.draft.emailTemplate) {
        expect(
          documentIssues(record.draft.emailTemplate, EMAIL_LAYOUT_SPEC),
        ).toEqual([]);
      }
    }
  });
});
