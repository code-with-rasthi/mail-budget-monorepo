import { readCatalog } from './catalog.js';
import {
  sameDesign,
  saveProblems,
  type NewsletterDesign,
} from './template-design.js';

const blank = (): NewsletterDesign => {
  const entry = readCatalog().find((e) => e.key === 'blank');
  if (entry?.kind !== 'EMAIL') throw new Error('blank catalog entry missing');
  return structuredClone(entry.design);
};

describe('newsletter template rules', () => {
  it('a catalog design can be saved', () => {
    expect(saveProblems(blank())).toEqual([]);
  });

  it('needs exactly one Newsletter body block and a footer', () => {
    const d = blank();
    d.email.content = d.email.content.filter((b) => b.type === 'EmailHeader');
    expect(saveProblems(d).map((p) => p.message)).toEqual([
      'Add exactly one Newsletter body block in Email layout',
      'Add an email footer with an unsubscribe link',
    ]);
  });

  it('reports document problems with full paths', () => {
    const d = blank();
    d.body.content.push({ type: 'Iframe', props: { id: 'x' } });
    expect(saveProblems(d)[0].path).toBe('body.content.0.type');
  });

  it('compares designs ignoring key order, root ids and empty zones', () => {
    const a = blank();
    const copy = structuredClone(a);
    const b: NewsletterDesign = {
      email: copy.email,
      body: copy.body,
      name: copy.name,
    };
    b.body = { ...b.body, zones: {} } as NewsletterDesign['body'];
    (b.email.root.props as Record<string, unknown>).id = 'root-1';
    expect(sameDesign(a, b)).toBe(true);
    b.name = 'Other';
    expect(sameDesign(a, b)).toBe(false);
  });
});
