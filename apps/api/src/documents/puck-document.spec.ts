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

it('validates profile URLs in newsletter social links', () => {
  const social = (x: string) => body([{
    type: 'EmailSocialLinks',
    props: { id: 'social', style, display: 'Icons only', iconSize: 16, iconTone: 'Dark', profiles: { x } },
  }]);
  for (const url of ['', 'https://example.test/profile']) {
    expect(paths(social(url), EMAIL_LAYOUT_SPEC)).toEqual([]);
  }
  for (const url of ['javascript:alert(1)', 'data:image/svg+xml,invalid', 'https://example.test/pro\u0000file']) {
    expect(paths(social(url), EMAIL_LAYOUT_SPEC)).toEqual(['content.0.props.profiles.x']);
  }
});

it('accepts article blocks with one padding number or four sides', () => {
  const block = text('t');
  const padded = (padding: Record<string, unknown>) =>
    body([{ ...block, props: { ...block.props, style: { ...style, padding: 12, ...padding } } }]);
  expect(paths(padded({}))).toEqual([]);
  expect(paths(padded({ paddingUnit: 'rem', paddingLinked: false, paddingTop: 1, paddingRight: 2, paddingBottom: 0, paddingLeft: 3 }))).toEqual([]);
});

describe('email header controls', () => {
  const masthead = {
    mode: 'color', backgroundColor: '#AABBCC', tintColor: '#334455', strength: 50,
    logoSource: 'publication', logoSrc: '', logoAlt: '', logoSize: 48, logoAlign: 'center',
    showLine: true, words: 'Together with', lineLogoSrc: '/partner.png', lineLogoAlt: 'Partner',
  };
  const email = (props: Record<string, unknown>) => ({ root: { props: { subject: '', preheader: '' } },
    content: [{ type: 'EmailImage', props: { id: 'header', name: 'Header', src: '', style, ...props } }],
  });

  it('accepts a solid header with no photo and keeps URL validation for plain images', () => {
    expect(paths(email({ masthead }), EMAIL_LAYOUT_SPEC)).toEqual([]);
    expect(paths(email({ src: 'javascript:alert(1)' }), EMAIL_LAYOUT_SPEC)).toContain('content.0.props.src');
  });

  it('validates saved header visibility and block references', () => {
    const doc = email({ masthead });
    const root = { ...doc.root.props, headerSectionId: 'intro', headerImageId: 'header', showHeader: false };
    const layout = { root: { props: root }, content: [
      { type: 'EmailSection', props: { id: 'intro', name: 'Masthead', style, content: doc.content } },
    ] };
    expect(paths(layout, EMAIL_LAYOUT_SPEC)).toEqual([]);
    const invalid = { ...layout, root: { props: { ...root, headerSectionId: 42, showHeader: 'false' } } };
    expect(paths(invalid, EMAIL_LAYOUT_SPEC)).toEqual(expect.arrayContaining(['root.props.headerSectionId', 'root.props.showHeader']));
  });

  it('accepts independent banner styles and checks their units, colors and dimensions', () => {
    const bannerStyle = { paddingUnit: 'rem', paddingLeft: 1.5, borderWidth: 2, borderColor: '#12AB34FF', radius: 12 };
    expect(paths(email({ masthead, bannerStyle }), EMAIL_LAYOUT_SPEC)).toEqual([]);
    const invalid = { ...bannerStyle, paddingLeft: 6, borderColor: 'red', radius: -1 };
    expect(paths(email({ masthead, bannerStyle: invalid }), EMAIL_LAYOUT_SPEC)).toEqual(expect.arrayContaining([
      'content.0.props.bannerStyle.paddingLeft', 'content.0.props.bannerStyle.borderColor', 'content.0.props.bannerStyle.radius',
    ]));
  });

  it('accepts an optional image destination and rejects unsafe links in email and article images', () => {
    expect(paths(email({ href: 'https://publication.test/story' }), EMAIL_LAYOUT_SPEC)).toEqual([]);
    expect(paths(email({ href: 'javascript:alert(1)' }), EMAIL_LAYOUT_SPEC)).toContain('content.0.props.href');
    const image = (href: string) => body([{ type: 'BodyImage', props: { id: 'image', style, src: '/photo.jpg', alt: 'Photo', href } }]);
    expect(paths(image('/story'))).toEqual([]);
    expect(paths(image('javascript:alert(1)'))).toContain('content.0.props.href');
  });

  it('keeps crop metadata for article and email images and rejects invalid originals', () => {
    const crop = { src: '/original.jpg', x: 0.125, y: 0.25, width: 0.75, height: 0.75 };
    const picture = (value: unknown) => body([
      { type: 'BodyImage', props: { id: 'crop', src: '/crop.jpg', style, alt: 'Photo', crop: value } },
    ]);
    expect(paths(picture(crop))).toEqual([]);
    expect(paths(email({ src: '/crop.jpg', crop }), EMAIL_LAYOUT_SPEC)).toEqual([]);
    expect(paths(picture({ ...crop, src: '//invalid.test/original.jpg' }))).toContain('content.0.props.crop.src');
    expect(paths(email({ src: '/crop.jpg', crop: { ...crop, width: -1 } }), EMAIL_LAYOUT_SPEC)).toContain('content.0.props.crop');
  });

  it('accepts custom opaque picker colors in canvas, header fields, and masthead', () => {
    const draft = email({ masthead: { ...masthead, backgroundColor: '#2370D5FF', tintColor: '#112233FF' } });
    const doc = { ...draft, root: { props: { ...draft.root.props, canvasColor: '#2370D5FF',
      articleHeaderStyles: { title: { color: '#2370D5FF' } } } } };
    expect(paths(doc, EMAIL_LAYOUT_SPEC)).toEqual([]);
  });

  it('validates header colors, ranges and image URLs', () => {
    expect(paths(email({ masthead: { ...masthead, logoSize: 200, strength: -10,
      backgroundColor: 'red', logoSrc: 'javascript:alert(1)' } }), EMAIL_LAYOUT_SPEC)).toEqual([
      'content.0.props.masthead.backgroundColor', 'content.0.props.masthead.strength',
      'content.0.props.masthead.logoSize', 'content.0.props.masthead.logoSrc',
    ]);
  });
});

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

  it('validates email appearance and explicit inbox overrides', () => {
    const design = (props: Record<string, unknown>) => ({ root: { props }, content: [block('EmailArticleBody', articleBody)] });
    expect(paths(design({ subjectOverride: 'Subject', preheaderOverride: '', emailAppearance: {
      colors: [{ source: '#FFFFFF', value: '#FFF4DB' }], headingFont: 'Outfit', bodyFont: 'Georgia',
    } }), EMAIL_LAYOUT_SPEC)).toEqual([]);
    expect(paths(design({ subjectOverride: 'S'.repeat(201), emailAppearance: {
      colors: [{ source: '#FFFFFF', value: '#FFF4DB' }, { source: '#ffffff', value: 'url(bad)' }], bodyFont: 'unknown',
    } }), EMAIL_LAYOUT_SPEC)).toEqual([
      'root.props.subjectOverride', 'root.props.emailAppearance.colors.1', 'root.props.emailAppearance.bodyFont',
    ]);
  });

  it('validates inline copy for both text and heading blocks in email sections', () => {
    const nested = (html: unknown) => body([block('EmailSection', {
      content: ['EmailText', 'EmailHeading'].map((type) =>
        block(type, { text: 'Title', inlineContent: { html } })),
    })]);
    expect(paths(nested('<strong>Title</strong>'), EMAIL_LAYOUT_SPEC)).toEqual([]);
    expect(paths(nested(123), EMAIL_LAYOUT_SPEC)).toEqual([
      'content.0.props.content.0.props.inlineContent.html',
      'content.0.props.content.1.props.inlineContent.html',
    ]);
  });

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
