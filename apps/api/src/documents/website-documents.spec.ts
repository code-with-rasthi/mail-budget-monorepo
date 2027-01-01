import { documentIssues } from './puck-document.js';
import { WEBSITE_SPEC } from './website-documents.js';

const style = {};
const doc = (content: unknown[], zones?: unknown) => ({
  root: { props: { title: 'Home' } },
  content,
  ...(zones ? { zones } : {}),
});
const paths = (d: unknown) =>
  documentIssues(d, WEBSITE_SPEC).map((i) => i.path.join('.'));

describe('website documents', () => {
  it('validates video count, card fields, and image URLs in carousels', () => {
    const video = { title: 'A video', url: 'https://youtu.be/abcdefghijk', thumbnail: '/cover.png', date: '', duration: '3:20' };
    const carousel = (videos: unknown[]) => doc([{
      type: 'Carousel', props: { id: 'videos', style, content: [], query: {}, settings: {}, videos },
    }]);
    expect(paths(carousel([video, { ...video, thumbnail: 'https://example.test/cover.png' }]))).toEqual([]);
    for (const thumbnail of ['javascript:alert(1)', 'data:image/svg+xml,invalid', 'mailto:reader@example.test', '/\\other.test', '/\t/other.test', '/'.repeat(2049), 42]) {
      expect(paths(carousel([{ ...video, thumbnail }]))).toContain('content.0.props.videos.0.thumbnail');
    }
    expect(paths(carousel([{ ...video, title: 'x'.repeat(501), date: 42, duration: 'x'.repeat(201) }]))).toEqual([
      'content.0.props.videos.0.title',
      'content.0.props.videos.0.date',
      'content.0.props.videos.0.duration',
    ]);
    expect(paths(carousel(Array.from({ length: 51 }, () => video)))).toContain('content.0.props.videos');
  });

  it('checks image and link fields in deep props and preserves named icons', () => {
    const nested = {
      icon: 'javascript:alert(1)',
      backgroundImage: 'data:image/svg+xml,invalid',
      backgroundImageMobile: '/\\other.test',
      logoSrc: 'mailto:reader@example.test',
      logoAlt: 'A short description',
    };
    const deep = Array.from({ length: 10 }).reduce<object>((layer) => ({ layer }), nested);
    const input = (style: object) => doc([{ type: 'Button', props: { id: 'button', icon: 'arrow-right', style } }]);
    const prefix = 'content.0.props.style.' + 'layer.'.repeat(10);
    expect(paths(input(deep))).toEqual(['icon', 'backgroundImage', 'backgroundImageMobile', 'logoSrc'].map((field) => prefix + field));
    expect(paths(input({ backgroundImage: '/cover.png', logoSrc: 'https://example.test/logo.png' }))).toEqual([]);
    expect(paths(input({ content: [{ type: 'Data', props: { url: 'javascript:alert(1)' } }] })))
      .toEqual(['content.0.props.style.content.0.props.url']);
  });

  it('accepts an Account widget in a header row and validates the signed-in and signed-out labels', () => {
    const withAccount = (props: Record<string, unknown>) => doc([{
      type: 'Container',
      props: { id: 'header-row', style, content: [{
        type: 'Account',
        props: { id: 'account', style, signInLabel: 'Sign in', accountLabel: 'My account', iconOnly: false, ...props },
      }] },
    }]);
    expect(paths(withAccount({}))).toEqual([]);
    expect(paths(withAccount({ signInLabel: 42, accountLabel: 'a'.repeat(121), iconOnly: 'yes' }))).toEqual([
      'content.0.props.content.0.props.signInLabel',
      'content.0.props.content.0.props.accountLabel',
      'content.0.props.content.0.props.iconOnly',
    ]);
  });

  it('accepts one account panel in the shared account layout and validates its copy and styling', () => {
    const panel = {
      type: 'AccountPanel',
      props: {
        id: 'account-panel', style,
        labels: {
          profile: 'Profile', name: 'Name', email: 'Email address', subscription: 'Subscription',
          plan: 'Plan', status: 'Status', emails: 'Email updates', unsubscribe: 'Unsubscribe',
          cancel: 'Cancel paid plan', signOut: 'Sign out',
        },
        design: {
          headingColor: '#17263D', headingSize: 19, labelColor: '#657288', dividerColor: '#E2E8F0',
          sectionGap: 24, buttonBackground: '#17263DFF', buttonColor: '#FFFFFF',
          buttonRadius: 8, buttonSize: 14, actionColor: '#A73D2C',
        },
      },
    };
    const header = (content: unknown[]) => ({
      ...doc([]),
      root: { props: { myAccount: doc(content) } },
    });
    const extra = { type: 'Text', props: { id: 'support', style, text: 'Need help?' } };
    expect(paths(header([panel, extra]))).toEqual([]);
    expect(paths(doc([panel]))).toEqual(['content.0.type']);
    expect(paths(header([extra]))).toContain('root.props.myAccount.content');
    expect(paths(header([{ ...panel, props: { ...panel.props, labels: {} } }])))
      .toContain('root.props.myAccount.content.0.props.labels.profile');
    const nested = { type: 'Section', props: { id: 'section', style, content: [panel] } };
    expect(paths(header([nested]))).toContain('root.props.myAccount.content.0.props.content.0.props.id');
  });

  it('validates the shared sign-in modal as a separate document with one top-level form', () => {
    const form = {
      type: 'SubscriberSignInForm',
      props: { id: 'form', style, label: 'Continue', placeholder: 'Email', layout: 'stacked', compact: false, showIcon: false },
    };
    const header = (content: unknown[], sides = {}) => ({
      ...doc([]),
      root: { props: { signInModal: {
        content,
        root: { props: { appearance: {
          width: 420, padding: 32, gap: 20, radius: 16, borderWidth: 1, opacity: 38,
          background: '#FFFFFF', borderColor: '#E2E8F0', backdrop: '#17263D', ...sides,
        } } },
      } } },
    });
    expect(paths(header([form]))).toEqual([]);
    expect(paths(header([form], { paddingTop: 10, paddingLeft: 48 }))).toEqual([]);
    expect(paths(header([form], { paddingLeft: '48px' }))).toEqual(['root.props.signInModal.root.props.appearance.paddingLeft']);
    expect(paths(doc([form]))).toEqual(['content.0.type']);
    expect(paths(header([]))).toContain('root.props.signInModal.content');
    expect(paths(header([form, { ...form, props: { ...form.props, id: 'second' } }]))).toContain('root.props.signInModal.content');
    expect(paths(header([form, { type: 'SitePart', props: { id: 'header', style, part: 'header' } }]))).toContain('root.props.signInModal.content.1.type');
    expect(paths(header([form, { type: 'Button', props: { id: 'link', style: { url: 'javascript:alert(1)' } } }]))).toContain('root.props.signInModal.content.1.props.style.url');
    expect(paths(header([{ type: 'Section', props: { id: 'section', style, content: [form] } }]))).toContain('root.props.signInModal.content.0.props.content.0.props.id');
  });

  it('accepts a styled divider inside a website section and bounds its optional label', () => {
    const divider = (label: unknown) => ({
      type: 'Divider', props: { id: 'line', label, style: {
        dividerStyle: 'dashed', dividerWidth: 60, dividerThickness: 3, dividerColor: '#123456', paddingTop: 20,
      } },
    });
    expect(paths(doc([{ type: 'Section', props: { id: 's', style, content: [divider('Chapter two')] } }]))).toEqual([]);
    expect(paths(doc([divider(undefined)]))).toEqual([]);
    expect(paths(doc([divider('a'.repeat(81))]))).toContain('content.0.props.label');
  });

  it('accepts a cropped image and validates its original source and rectangle', () => {
    const crop = { src: '/original.png', x: 0, y: 0.25, width: 1, height: 0.75 };
    const image = (value: Record<string, unknown>) => doc([
      { type: 'Image', props: { id: 'image', src: '/crop.png', style, crop: value } },
    ]);
    expect(paths(image(crop))).toEqual([]);
    expect(paths(image({ ...crop, height: 1 }))).toContain('content.0.props.crop');
    expect(paths(image({ ...crop, src: 'javascript:alert(1)' }))).toContain('content.0.props.crop.src');
  });
  it('accepts all six website heading levels', () => {
    const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((level) => ({
      type: 'Heading', props: { id: level, text: 'Heading', style, level },
    }));
    expect(paths(doc(headings))).toEqual([]);
  });
  it('accepts optional image destinations and rejects unsafe links', () => {
    const image = (href?: unknown) => ({ type: 'Image', props: { id: 'image', style, src: '/photo.jpg', ...(href === undefined ? {} : { href }) } });
    expect(paths(doc([image()]))).toEqual([]);
    expect(paths(doc([image('/story')]))).toEqual([]);
    expect(paths(doc([image('javascript:alert(1)')]))).toContain('content.0.props.href');
    expect(paths(doc([image(42)]))).toContain('content.0.props.href');
  });
  it('accepts nested sections and blocks in zones', () => {
    const d = doc(
      [
        {
          type: 'Section',
          props: {
            id: 's',
            style,
            content: [
              { type: 'Heading', props: { id: 'h', style, text: 'Hi' } },
            ],
          },
        },
      ],
      { 's:extra': [{ type: 'Text', props: { id: 't', style, text: 'x' } }] },
    );
    expect(documentIssues(d, WEBSITE_SPEC)).toEqual([]);
  });

  it('accepts legacy plain copy and checks optional rich copy on text and headings', () => {
    const copy = (type: string, html: unknown) => ({
      type, props: { id: type, style, text: 'Hi', inlineContent: { html } },
    });
    expect(paths(doc([copy('Heading', '<strong>Hi</strong>'), copy('Text', '<s>Hi</s>')]))).toEqual([]);
    expect(paths(doc([copy('Heading', 42), copy('Text', 'x'.repeat(100_001))]))).toEqual([
      'content.0.props.inlineContent.html',
      'content.1.props.inlineContent.html',
    ]);
  });

  it('accepts site appearance on a shared header and block font overrides', () => {
    const header = doc([
      { type: 'Heading', props: { id: 'h', text: 'Header', style: { font: 'Arial', useSiteFont: false } } },
    ]);
    expect(paths({ ...header, root: { props: { ...header.root.props, siteAppearance: {
      colors: [{ source: '#2370D5', value: '#A43157' }],
      headingFont: 'Georgia',
      bodyFont: 'Inter',
    } } } })).toEqual([]);
  });

  it('checks every link and image, however deeply nested', () => {
    const d = doc([
      {
        type: 'Menu',
        props: {
          id: 'm',
          style,
          items: [{ label: 'Bad', href: 'javascript:alert(1)' }],
        },
      },
      {
        type: 'Button',
        props: { id: 'b', style: { url: 'https://ok.example' }, href: '/fine' },
      },
      {
        type: 'Image',
        props: { id: 'i', style, src: 'data:image/svg+xml,<svg/>' },
      },
    ]);
    expect(paths(d)).toEqual([
      'content.0.props.items.0.href',
      'content.2.props.src',
    ]);
  });

  it('rejects email blocks and unknown types', () => {
    expect(
      paths(doc([{ type: 'EmailFooter', props: { id: 'f', style } }])),
    ).toEqual(['content.0.type']);
  });

  it('applies the editor’s form limits', () => {
    const field = {
      id: 'email',
      type: 'email',
      label: 'Email',
      placeholder: '',
      required: true,
      width: 'full',
      options: [],
    };
    const form = (fields: unknown[]) =>
      doc([
        {
          type: 'Form',
          props: {
            id: 'f',
            style,
            fields,
            layout: 'stacked',
            theme: {},
            submitLabel: 'Send',
          },
        },
      ]);
    expect(paths(form([field]))).toEqual([]);
    expect(paths(form([field, field]))).toEqual(['content.0.props.fields.1']);
    expect(
      paths(
        form(Array.from({ length: 31 }, (_, i) => ({ ...field, id: `f${i}` }))),
      ),
    ).toEqual(['content.0.props.fields']);
  });

  it('applies the editor’s testimonial limits and checks their images', () => {
    const item = {
      quote: 'Great.',
      name: 'Ada',
      role: 'Editor',
      image: '',
      logo: '',
    };
    const block = (items: unknown[]) =>
      doc([
        {
          type: 'Testimonials',
          props: { id: 't', style, items, theme: {}, settings: {} },
        },
      ]);
    expect(
      paths(
        block([
          item,
          { ...item, image: '/a.png', logo: 'https://x.example/l.png' },
        ]),
      ),
    ).toEqual([]);
    expect(
      paths(
        block([
          { ...item, image: 'javascript:alert(1)' },
          { ...item, logo: 'data:image/png;base64,AAAA' },
          { ...item, quote: 'x'.repeat(5001) },
        ]),
      ),
    ).toEqual([
      'content.0.props.items.0.image',
      'content.0.props.items.1.logo',
      'content.0.props.items.2',
    ]);
    expect(paths(block(Array.from({ length: 31 }, () => item)))).toEqual([
      'content.0.props.items',
    ]);
  });

  it('requires a content slot on container blocks', () => {
    expect(
      paths(doc([{ type: 'Container', props: { id: 'c', style } }])),
    ).toEqual(['content.0.props.content']);
  });
});
