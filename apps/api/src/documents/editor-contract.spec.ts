// Contract test: everything the editor ships must pass the API's document
// checks, so saving an untouched default never fails. Imports the editor's
// own source from apps/web (pure data modules, no React).
import { documentIssues } from './puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from './post-documents.js';

describe('editor documents pass API validation', () => {
  it('the starter newsletter layout', async () => {
    const { initialNewsletter } =
      await import('../../../web/src/puck/newsletter/document.ts');
    expect(documentIssues(initialNewsletter, EMAIL_LAYOUT_SPEC)).toEqual([]);
  });

  it('every default newsletter template (body and email layout)', async () => {
    const mod = await import('../../../web/src/content/template-defaults.ts');
    const designs = Object.values(mod).flatMap((v) =>
      Array.isArray(v) ? v : [v],
    );
    const withDocs = designs.filter(
      (d): d is { body: unknown; email: unknown } =>
        !!d && typeof d === 'object' && 'body' in d && 'email' in d,
    );
    expect(withDocs.length).toBeGreaterThan(0);
    for (const design of withDocs) {
      expect(documentIssues(design.body, BODY_SPEC)).toEqual([]);
      expect(documentIssues(design.email, EMAIL_LAYOUT_SPEC)).toEqual([]);
    }
  });

  it('the sample article bodies', async () => {
    const mod = await import('../../../web/src/content/fixtures.ts');
    const records = Object.values(mod)
      .flatMap((v) =>
        Array.isArray(v)
          ? v
          : typeof v === 'object' && v && 'records' in v
            ? (v as { records: unknown[] }).records
            : [],
      )
      .filter(
        (r): r is { draft: { body: unknown; emailTemplate?: unknown } } =>
          !!r && typeof r === 'object' && 'draft' in r,
      );
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(documentIssues(record.draft.body, BODY_SPEC)).toEqual([]);
      if (record.draft.emailTemplate)
        expect(
          documentIssues(record.draft.emailTemplate, EMAIL_LAYOUT_SPEC),
        ).toEqual([]);
    }
  });
});
