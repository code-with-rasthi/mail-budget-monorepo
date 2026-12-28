import { lockedEmailBody, OPENING_MAX_CHARACTERS, OPENING_MAX_WORDS, postOpening } from './post-opening.js';

const block = (type: string, props: object = {}) => ({ type, props: { id: Math.random().toString(36), style: {}, ...props } });
const text = (html: string) => block('BodyText', { html });
const doc = (...content: object[]) => ({ root: { props: {} }, content });
const shown = (body: unknown) => JSON.stringify(postOpening(body));
const long = (word: string, count: number) => Array(count).fill(word).join(' ');

describe('postOpening', () => {
  it('keeps the first blocks and drops the rest', () => {
    const result = shown(doc(text('<p>First words</p>'), text(`<p>${long('hidden', 40)}</p>`), text('<p>SECRET</p>')));
    expect(result).toContain('First words');
    expect(result).not.toContain('SECRET');
  });

  it('shortens a post that is one long block', () => {
    const [only] = postOpening(doc(text(`<p>${long('word', 3000)} SECRET</p>`))).content;
    const html = String(only.props.html);
    expect(html).toMatch(/^<p>word .*…<\/p>$/);
    expect(html.split(' ').length).toBeLessThanOrEqual(OPENING_MAX_WORDS);
  });

  it('never shows more than a third, also without spaces between words', () => {
    const chinese = '字'.repeat(300);
    const [only] = postOpening(doc(text(`<p>${chinese}</p>`))).content;
    expect(String(only.props.html).match(/字/g)).toHaveLength(100);
    const [big] = postOpening(doc(text(`<p>${'字'.repeat(9000)}</p>`))).content;
    expect(String(big.props.html).match(/字/g)).toHaveLength(OPENING_MAX_CHARACTERS);
  });

  it('stops at anything that is not text, and hides what columns and zones hold', () => {
    const columns = block('BodyColumns', { left: [text('<p>SECRET</p>')], right: [] });
    const body = { ...doc(text('<p>Hi</p>'), columns, text(`<p>${long('more', 50)}</p>`)), zones: { a: [text('SECRET')] } };
    expect(postOpening(body).content).toHaveLength(1);
    expect(shown(body)).not.toContain('SECRET');
    expect(postOpening(doc(block('BodyImage', { src: '/secret.png' }), text('<p>x</p>'))).content).toEqual([]);
  });

  it('does not end on a heading or a line', () => {
    const body = doc(text('<p>Hi there</p>'), block('BodyDivider'), block('BodyHeading', { html: 'Next' }), text(`<p>${long('x', 90)}</p>`), block('BodyImage'));
    const types = postOpening(body).content.map(({ type }) => type);
    expect(types.at(-1)).toBe('BodyText');
    expect(postOpening(doc(block('BodyHeading', { html: 'Hi' }), block('BodyImage'), text(long('x', 90)))).content).toEqual([]);
  });

  it('leaves safe HTML when it shortens', () => {
    const [only] = postOpening(doc(text(`<p>a <b title="1 > 0">bold</b> <!-- SECRET --> &amp; ${long('&amp;', 200)}</p>`))).content;
    const html = String(only.props.html);
    expect(html).not.toContain('SECRET');
    expect(html.replace(/^<p>|<\/p>$/g, '')).not.toMatch(/[<>]|&(?!amp;|gt;)/);
  });

  it('copes with an empty or broken body', () => {
    for (const body of [null, {}, doc()]) expect(postOpening(body).content).toEqual([]);
  });
});

describe('lockedEmailBody', () => {
  it('is the opening with a button, and nothing else of the post', () => {
    const body = doc(text('<p>Hi</p>'), text(`<p>${long('hidden', 40)}</p>`), text('<p>SECRET</p>'));
    const { content } = lockedEmailBody(body, 'https://a.test/articles/x');
    expect(JSON.stringify(content)).not.toContain('SECRET');
    expect(content.slice(0, -2)).toEqual(postOpening(body).content);
    expect(content.at(-1)).toMatchObject({ type: 'BodyButton', props: { href: 'https://a.test/articles/x' } });
  });
});
