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

  it('needs exactly one Article Content block and an unsubscribe widget', () => {
    const d = blank();
    d.email.content = [];
    expect(saveProblems(d).map((p) => p.message)).toEqual([
      'Include Article Content exactly once in the email layout',
      'Add an Unsubscribe widget to the email layout',
    ]);
  });

  it('requires the unsubscribe widget in an active slot and protects its URL', () => {
    const d = blank();
    const link = { type: 'EmailUnsubscribe', props: { id: 'link', style: {} } };
    const columns = {
      type: 'EmailColumns',
      props: {
        id: 'columns', style: {}, columnLayout: { desktop: [50, 50] },
        left: [], right: [] as (typeof link)[], third: [link],
      },
    };
    d.email.content[2].props.content = [columns];
    expect(saveProblems(d)[0].message).toBe('Move the content into a visible column');
    columns.props.third = [];
    expect(saveProblems(d).map((p) => p.message)).toEqual([
      'Add an Unsubscribe widget to the email layout',
    ]);
    columns.props.right = [link];
    expect(saveProblems(d)).toEqual([]);
    Object.assign(link.props, { href: 'https://example.com' });
    expect(saveProblems(d)[0].message).toContain('supplied automatically');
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
