import { rebindPageIds, templatePageIds } from './page-links.js';

describe('templatePageIds', () => {
  it('maps template page keys to site pages at the same path', () => {
    const template = {
      pages: [
        { key: 'cloudline-home', path: '/' },
        { key: 'cloudline-about', path: '/about' },
        { key: 'cloudline-gone', path: '/gone' },
      ],
    };
    expect(
      templatePageIds(template, [
        { id: 'p1', path: '/' },
        { id: 'p2', path: '/about' },
      ]),
    ).toEqual({ 'cloudline-home': 'p1', 'cloudline-about': 'p2' });
  });

  it('is empty without template content', () => {
    expect(templatePageIds(null, [{ id: 'p1', path: '/' }])).toEqual({});
  });
});

describe('rebindPageIds', () => {
  it('replaces known page ids at any depth and leaves the rest', () => {
    const doc = {
      content: [
        {
          type: 'Menu',
          props: {
            items: [
              { label: 'About', pageId: 'cloudline-about', href: '' },
              { label: 'Mine', pageId: 'p9', href: '' },
            ],
          },
        },
      ],
      root: { props: {} },
    };
    const out = rebindPageIds(doc, { 'cloudline-about': 'p2' });
    expect(out.content[0].props.items.map((i) => i.pageId)).toEqual([
      'p2',
      'p9',
    ]);
    expect(out.root).toBe(doc.root); // unchanged branches are shared
    expect(doc.content[0].props.items[0].pageId).toBe('cloudline-about'); // input untouched
  });
});
