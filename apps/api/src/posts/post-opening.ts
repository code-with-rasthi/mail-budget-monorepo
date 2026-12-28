import type { PuckBlock, PuckDocument } from '../documents/puck-document.js';

/**
 * The opening of a locked post: all that people without access get, on the website and
 * by email. Everything after it stays on the server.
 *
 * At most a third of the text, and never more than this. Whole blocks come first; the
 * block that doesn't fit is shortened to plain text. Anything other than text (a picture,
 * a button, columns) ends the opening, because it can't be shortened.
 */
export const OPENING_MAX_WORDS = 120;
export const OPENING_MAX_CHARACTERS = 800;

const TEXT = new Set(['BodyText', 'BodyHeading', 'BodyList']);

/** The words of a rich-text field. Entities stay as they are, so this is still safe HTML. */
const plain = (html: unknown) =>
  typeof html === 'string'
    ? html
        .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
// By character, not by code unit: a cut never splits an emoji.
const characters = (text: string) => Array.from(text).length;
const words = (text: string) => (text ? text.split(' ').length : 0);

function textLength(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + textLength(item), 0);
  if (!value || typeof value !== 'object') return 0;
  const { type, props } = value as Partial<PuckBlock>;
  if (typeof type !== 'string' || !props) return 0;
  if (TEXT.has(type)) return characters(plain(props.html));
  return Object.values(props).reduce<number>((sum, item) => sum + (Array.isArray(item) ? textLength(item) : 0), 0);
}

/** The start of `text`, ending after a whole word where the language has spaces. */
function shorten(text: string, maxCharacters: number, maxWords: number) {
  const byWords = text.split(' ').slice(0, maxWords).join(' ');
  if (characters(byWords) <= maxCharacters) return byWords;
  const cut = Array.from(byWords).slice(0, maxCharacters).join('').replace(/&[#\w]*$/, '');
  const space = cut.lastIndexOf(' ');
  return (space > cut.length / 2 ? cut.slice(0, space) : cut).trim();
}

export function postOpening(body: unknown): PuckDocument {
  const blocks = (body as Partial<PuckDocument> | null)?.content;
  const opening: PuckBlock[] = [];
  let charactersLeft = Math.min(OPENING_MAX_CHARACTERS, Math.floor(textLength(blocks) / 3));
  let wordsLeft = OPENING_MAX_WORDS;
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block.type === 'BodyDivider') {
      opening.push(block);
      continue;
    }
    if (!TEXT.has(block.type)) break;
    const text = plain(block.props.html);
    if (characters(text) > charactersLeft || words(text) > wordsLeft) {
      const start = block.type === 'BodyText' ? shorten(text, charactersLeft, wordsLeft) : '';
      if (start) opening.push({ ...block, props: { ...block.props, html: `<p>${start}…</p>` } });
      break;
    }
    opening.push(block);
    charactersLeft -= characters(text);
    wordsLeft -= words(text);
  }
  // A heading or a line with nothing under it says nothing.
  while (opening.length && ['BodyHeading', 'BodyDivider'].includes(opening.at(-1)!.type)) opening.pop();
  return { root: { props: {} }, content: opening };
}

/** The same opening as an email body: what a paid post looks like to readers who don't pay. */
export function lockedEmailBody(body: unknown, href: string): PuckDocument {
  const { root, content } = postOpening(body);
  const style = { align: 'center', marginTop: 24, marginBottom: 24 };
  return {
    root,
    content: [
      ...content,
      {
        type: 'BodyText',
        props: { id: 'locked-note', name: 'Paid story', style, html: '<p>The rest of this story is for paid subscribers.</p>' },
      },
      {
        type: 'BodyButton',
        props: {
          id: 'locked-button', name: 'Keep reading', label: 'Keep reading', href,
          style: { ...style, radius: 8, buttonFill: '#17263D', buttonTextColor: '#FFFFFF' },
        },
      },
    ],
  };
}
