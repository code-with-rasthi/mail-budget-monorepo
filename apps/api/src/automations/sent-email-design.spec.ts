import { editorModule } from '../documents/editor-source.js';
import type { PuckDocument } from '../documents/puck-document.js';
import type { WelcomeRenderInput } from '../email/newsletter-renderer.js';
import { personalize } from '../email/subscriber-mailer.js';
import { sentEmailDesign, type SentPost } from './sent-email-design.js';
import { validateEmailDesign } from './workflow-validation.js';

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
const { prepareArticleEmail } = await editorModule<{
  prepareArticleEmail: (article: object, template: object, baseUrl: string, createdAt: string, options: object) => { html: string };
}>('content/email-template.ts');

const baseUrl = 'http://localhost:3000';
const publication = { name: 'North Star', logoUrl: null, mailingAddress: '1 Main St' };
const post: SentPost = {
  title: 'Tea & maps',
  excerpt: 'A short walk',
  byline: 'Ada & Bob',
  publishedAt: new Date('2026-03-02T10:00:00Z'),
  readingMinutes: 4,
  categories: 'Travel, Food',
  coverUrl: 'https://img.test/cover.jpg',
};
const body: PuckDocument = {
  root: { props: {} },
  content: [
    { type: 'BodyText', props: { id: 't', style: {}, html: '<p>Hello {{first_name}}</p>' } },
    { type: 'BodyContainer', props: { id: 'c', style: {}, content: [
      { type: 'BodyButton', props: { id: 'b', style: {}, label: 'Read the story', href: '' } },
    ] } },
  ],
};
const footer = { type: 'EmailFooter', props: { id: 'f', style: {}, text: 'Thanks', unsubscribeLabel: 'Unsubscribe', unsubscribeUrl: '{{unsubscribe_url}}' } };
const articleBody = (props = {}) => ({ type: 'EmailArticleBody', props: { id: 'body', style: {}, showTitle: true, showMeta: true, ...props } });
const layout = (props: object, content: PuckDocument['content']): PuckDocument => ({ root: { props: { ...props } }, content });

const layouts: Record<string, { email: PuckDocument; shows: string[]; hides: string[] }> = {
  'the current layout with post blocks': {
    email: layout({ layoutVersion: 2, subjectOverride: 'x', preheaderOverride: 'y' }, [
      { type: 'EmailSection', props: { id: 's', style: {}, content: [
        { type: 'EmailPostTitle', props: { id: 'w1', style: {} } },
        { type: 'EmailColumns', props: { id: 'cols', style: {},
          left: [{ type: 'EmailAuthors', props: { id: 'w2', style: {} } }],
          right: [{ type: 'EmailDate', props: { id: 'w3', style: {} } }] } },
        { type: 'EmailExcerpt', props: { id: 'w4', style: {} } },
        { type: 'EmailCategories', props: { id: 'w5', style: {} } },
        { type: 'EmailReadingTime', props: { id: 'w6', style: {} } },
        { type: 'EmailCover', props: { id: 'w7', style: {} } },
      ] } },
      articleBody(),
      { type: 'EmailUnsubscribe', props: { id: 'u', style: {} } },
    ]),
    shows: ['Tea &amp; maps', 'Ada &amp; Bob', 'Mar 2, 2026', 'A short walk', 'Travel, Food', '4 min read', 'https://img.test/cover.jpg'],
    hides: [],
  },
  'an older layout with a header': {
    email: layout(
      { articleHeader: { subtitle: true, date: true, readingTime: false, cover: true }, articleHeaderImage: { src: 'https://img.test/banner.png', alt: 'Banner' } },
      [{ type: 'EmailHeader', props: { id: 'h', style: { padding: 12 }, text: 'The Dispatch' } }, articleBody(), footer],
    ),
    shows: ['The Dispatch', 'Tea &amp; maps', 'Ada &amp; Bob', 'Mar 2, 2026', 'A short walk', 'https://img.test/banner.png'],
    hides: ['4 min read', 'https://img.test/cover.jpg'],
  },
  'an older layout without a header': {
    email: layout({}, [articleBody({ showMeta: false }), footer]),
    shows: ['Tea &amp; maps'],
    hides: ['Ada &amp; Bob', '4 min read'],
  },
  'a layout from before Article Content': {
    email: layout({}, [{ type: 'EmailHeader', props: { id: 'h', style: {}, text: 'The Dispatch' } }, { type: 'EmailText', props: { id: 'sample', style: {}, text: 'Sample story' } }, footer]),
    shows: ['The Dispatch', 'Tea &amp; maps', 'Ada &amp; Bob', '4 min read'],
    hides: ['Sample story'],
  },
};

describe('sentEmailDesign with the real renderer', () => {
  it.each(Object.entries(layouts))('keeps what readers saw in %s', (_name, { email, shows, hides }) => {
    const sent = prepareArticleEmail(
      { title: post.title, excerpt: post.excerpt, image: post.coverUrl, author: post.byline, publicationDate: post.publishedAt!.toISOString(),
        readingMinutes: 4, categories: [{ name: 'Travel' }, { name: 'Food' }], body },
      email, baseUrl, '2026-03-02T10:00:00Z', { publication, unsubscribeUrl: '{{unsubscribe_url}}', postUrl: 'https://ns.test/articles/tea' },
    ).html;
    const { design } = sentEmailDesign({ subject: 'Hi {{first_name}}', preheader: 'One\ntwo', body, email, post, postUrl: 'https://ns.test/articles/tea' });
    expect(validateEmailDesign(design).issues).toEqual([]);
    const copy = renderWelcomeEmail({ subject: 'Hi {{first_name}}', body: '', design }, publication, baseUrl);

    for (const text of [...shows, 'Hello ', '{{unsubscribe_url}}', 'https://ns.test/articles/tea']) {
      expect(sent, `sent: ${text}`).toContain(text);
      expect(copy.html, `copy: ${text}`).toContain(text);
    }
    for (const text of hides) {
      expect(sent, `sent: ${text}`).not.toContain(text);
      expect(copy.html, `copy: ${text}`).not.toContain(text);
    }
    expect(copy.preheader).toBe('One two');
    expect(design.email.root.props).toMatchObject({ subject: 'Hi {{first_name}}', preheader: 'One two' });
    expect(design.email.root.props).not.toHaveProperty('subjectOverride');
  });

  it('drops buttons that had nowhere to lead', () => {
    const { design } = sentEmailDesign({ subject: 's', preheader: '', body, email: layouts['an older layout without a header'].email, post, postUrl: null });
    expect(JSON.stringify(design.body)).not.toContain('Read the story');
  });

  it('keeps the first-name field, for readers with and without a name', () => {
    const field = (owner: string, fallback: string, words = 'Sam') =>
      `<budgetly-first-name data-owner="${owner}" data-fallback="${fallback}">${words}</budgetly-first-name>`;
    const personal: PuckDocument = {
      root: { props: {} },
      content: [
        { type: 'BodyText', props: { id: "t'1", style: {}, html: `<p>Hello ${field('t%271', 'dear &lt;Tea&gt; &amp; {Co}')}! Bye ${field('t%271', 'x', 'Again')}, ${field('elsewhere', 'x', 'Words')}.</p>`, inlineContent: { html: 'Unused' } } },
      ],
    };
    const email = layout({ layoutVersion: 2 }, [
      { type: 'EmailHeading', props: { id: 'head', style: {}, text: 'Hey', html: 'Unused', inlineContent: { html: `Hey ${field('head', '')}` } } },
      articleBody(),
      footer,
    ]);
    // The arguments of the web app's render-email route.
    const sent = prepareArticleEmail(
      { title: 'T', excerpt: '', image: '', author: '', readingMinutes: 1, body: personal },
      email, baseUrl, '2026-03-02T10:00:00Z', { publication, unsubscribeUrl: '{{unsubscribe_url}}', firstName: '{{first_name}}', postUrl: null },
    ).html;
    const { design } = sentEmailDesign({ subject: 'Hi', preheader: '', body: personal, email, post, postUrl: null });
    const copy = renderWelcomeEmail({ subject: 'Hi', body: '', design }, publication, baseUrl).html;

    for (const [name, hello, hey] of [
      ['Ada <3', 'Hello Ada &lt;3! Bye Again, Words.', 'Hey Ada &lt;3'],
      [null, 'Hello dear &lt;Tea&gt; &amp; Co! Bye Again, Words.', 'Hey there'],
    ] as const) {
      for (const html of [sent, copy]) {
        expect(personalize(html, name, true)).toContain(hello);
        expect(personalize(html, name, true)).toContain(hey);
      }
    }
  });
});
