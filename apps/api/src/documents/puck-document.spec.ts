import { documentIssues } from './puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from './post-documents.js';
import { isSafeUrl } from './safe-url.js';

const style = { color: '#000' };
const text = (id: string, html = '<p>Hi</p>') => ({
  type: 'BodyText',
  props: { id, name: 'Text', style, html },
});
const body = (content: unknown[]) => ({ root: { props: {} }, content });
const paths = (doc: unknown, spec = BODY_SPEC) =>
  documentIssues(doc, spec).map((i) => i.path.join('.'));

describe('body documents', () => {
  it('accepts a valid document with nested slots', () => {
    const doc = body([
      text('a'),
      {
        type: 'BodyColumns',
        props: { id: 'c', style, left: [text('b')], right: [] },
      },
      {
        type: 'BodyButton',
        props: { id: 'd', style, label: 'Go', href: 'mailto:hi@example.com' },
      },
    ]);
    expect(documentIssues(doc, BODY_SPEC)).toEqual([]);
  });

  it('rejects unknown blocks, duplicate ids and missing slots, with paths', () => {
    const doc = body([
      text('a'),
      text('a'),
      { type: 'Script', props: { id: 'x' } },
      { type: 'BodyContainer', props: { id: 'k', style } },
    ]);
    expect(paths(doc)).toEqual([
      'content.1.props.id',
      'content.2.type',
      'content.3.props.content',
    ]);
  });

  it('rejects unsafe links and images', () => {
    const doc = body([
      {
        type: 'BodyButton',
        props: { id: 'a', style, label: 'x', href: 'javascript:alert(1)' },
      },
      {
        type: 'BodyImage',
        props: { id: 'b', style, alt: '', src: 'data:image/png;base64,xx' },
      },
    ]);
    expect(paths(doc)).toEqual(['content.0.props.href', 'content.1.props.src']);
  });

  it('accepts lists, all heading levels and an unfinished YouTube block', () => {
    const doc = body([
      { type: 'BodyList', props: { id: 'list', style, html: '<ul><li>Item</li></ul>' } },
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((level) => ({
        type: 'BodyHeading', props: { id: level, style, level, html: 'Heading' },
      })),
      { type: 'BodyVideo', props: { id: 'video', style, url: '', thumbnail: '', title: '' } },
    ]);
    expect(paths(doc)).toEqual([]);
  });

  it('limits nesting depth and block count', () => {
    let nested: unknown = text('leaf');
    for (let i = 0; i < 10; i++)
      nested = {
        type: 'BodyContainer',
        props: { id: `n${i}`, style, content: [nested] },
      };
    expect(documentIssues(body([nested]), BODY_SPEC)[0].message).toMatch(
      /at most 8 levels/,
    );

    const many = Array.from({ length: 401 }, (_, i) => text(`t${i}`));
    expect(documentIssues(body(many), BODY_SPEC)[0].message).toMatch(
      /at most 400 blocks/,
    );
  });

  it('rejects zones and malformed roots', () => {
    expect(
      paths({ root: { props: {} }, content: [], zones: { x: [] } }),
    ).toEqual(['zones']);
    expect(paths({ content: [] })).toEqual(['root.props']);
    expect(paths('nope')).toEqual(['']);
  });
});

describe('email layouts', () => {
  const block = (type: string, props: Record<string, unknown> = {}) => ({
    type,
    props: { id: type, style, ...props },
  });
  const articleBody = { showTitle: true, showMeta: false };

  it('allows the unsubscribe placeholder and checks button links in style', () => {
    const doc = {
      root: { props: { subject: 'Hi' } },
      content: [
        block('EmailArticleBody', articleBody),
        {
          type: 'EmailButton',
          props: { id: 'btn', style: { url: 'javascript:x' } },
        },
        block('EmailFooter', {
          text: '',
          unsubscribeLabel: 'Unsubscribe',
          unsubscribeUrl: '{{unsubscribe_url}}',
        }),
      ],
    };
    expect(paths(doc, EMAIL_LAYOUT_SPEC)).toEqual([
      'content.1.props.style.url',
    ]);
  });

  it('accepts independent header field styles and validates their value types', () => {
    const doc = {
      root: {
        props: {
          articleHeader: { title: true, subtitle: false, categories: true },
          articleHeaderImage: { src: '/header.jpg', alt: 'Banner' },
          articleHeaderStyles: {
            title: { font: 'Georgia', fontSize: 34, color: '#123456' },
            subtitle: { fontSize: 19 },
          },
        },
      },
      content: [block('EmailArticleBody', articleBody)],
    };
    expect(documentIssues(doc, EMAIL_LAYOUT_SPEC)).toEqual([]);
    const invalid = {
      ...doc,
      root: { props: {
        articleHeaderStyles: { title: { fontSize: 'large' } },
        articleHeaderImage: { src: 'javascript:example', alt: 'Banner' },
      } },
    };
    expect(paths(invalid, EMAIL_LAYOUT_SPEC)).toEqual([
      'root.props.articleHeaderImage.src',
      'root.props.articleHeaderStyles.title.fontSize',
    ]);
  });

  it('allows the Newsletter body block once, at the top level only', () => {
    const twice = {
      root: { props: {} },
      content: [
        block('EmailArticleBody', articleBody),
        {
          ...block('EmailArticleBody', articleBody),
          props: { ...block('EmailArticleBody', articleBody).props, id: 'b2' },
        },
      ],
    };
    expect(documentIssues(twice, EMAIL_LAYOUT_SPEC)[0].message).toMatch(
      /only once/,
    );

    const nested = {
      root: { props: {} },
      content: [
        block('EmailColumns', {
          left: [block('EmailArticleBody', articleBody)],
          right: [],
        }),
      ],
    };
    expect(documentIssues(nested, EMAIL_LAYOUT_SPEC)[0].message).toMatch(
      /top level/,
    );
  });

  it('does not accept body blocks in an email layout', () => {
    expect(
      paths({ root: { props: {} }, content: [text('a')] }, EMAIL_LAYOUT_SPEC),
    ).toEqual(['content.0.type']);
  });
});

describe('isSafeUrl', () => {
  it.each([
    ['https://example.com/a', {}, true],
    ['/relative', {}, true],
    ['#section', {}, true],
    ['#section', { image: true }, false],
    ['mailto:a@b.co', {}, true],
    ['tel:+1(555)010', {}, true],
    ['tel:+1 555', {}, false],
    ['mailto:a@b.co', { image: true }, false],
    ['javascript:alert(1)', {}, false],
    ['//evil.com/x', {}, false],
    ['https://ex\\ample.com', {}, false],
    ['', {}, true],
  ])('%j %j → %s', (url, opts, ok) => expect(isSafeUrl(url, opts)).toBe(ok));
});
