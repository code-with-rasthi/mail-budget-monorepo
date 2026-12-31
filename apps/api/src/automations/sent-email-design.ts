import { randomUUID } from 'node:crypto';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from '../documents/post-documents.js';
import type { DocumentSpec, PuckBlock, PuckDocument } from '../documents/puck-document.js';
import { escapeHtml } from '../email/subscriber-mailer.js';
import type { NewsletterDesign } from '../templates/template-design.js';
import { decodeEntities } from './workflow-validation.js';

/** What the post's own blocks (title, authors, cover...) showed in the email. */
export interface SentPost {
  title: string;
  excerpt: string;
  byline: string;
  publishedAt: Date | null;
  readingMinutes: number;
  categories: string;
  coverUrl: string;
}

type Style = Record<string, unknown>;

/**
 * The editor's first-name field, only filled in when a post is rendered. As text,
 * `{{first_name|fallback}}` is filled in by SubscriberMailer for any email. Mirrors
 * renderRichText in apps/web/src/content/render.ts: only a block's own first field counts.
 */
function firstNameAsText(html: string, blockId: string): string {
  const owner = encodeURIComponent(blockId).replace(/'/g, '%27');
  let found = false;
  return html.replace(/<budgetly-first-name\b([^>]*)>([\s\S]*?)<\/budgetly-first-name\s*>/gi, (_, attributes: string, original: string) => {
    const fallback = /(?:^|\s)data-fallback="([^"]*)"/i.exec(attributes)?.[1];
    if (found || fallback === undefined || /(?:^|\s)data-owner="([^"]+)"/i.exec(attributes)?.[1] !== owner) return original;
    found = true;
    const word = decodeEntities(fallback).trim().slice(0, 80).toWellFormed() || 'there';
    return `{{first_name|${escapeHtml(word).replace(/[{}|]/g, '')}}}`;
  });
}

/** Post blocks keep their rich text in `html`, newsletter blocks in `inlineContent.html`. */
function withFirstNameText(block: PuckBlock): PuckBlock {
  const { id, html, inlineContent } = block.props as PuckBlock['props'] & { html?: unknown; inlineContent?: { html?: unknown } };
  if (block.type !== 'EmailText' && block.type !== 'EmailHeading')
    return typeof html === 'string' ? { ...block, props: { ...block.props, html: firstNameAsText(html, id) } } : block;
  if (typeof inlineContent?.html !== 'string') return block;
  return { ...block, props: { ...block.props, inlineContent: { ...inlineContent, html: firstNameAsText(inlineContent.html, id) } } };
}

function mapBlocks(blocks: PuckBlock[], spec: DocumentSpec, change: (block: PuckBlock) => PuckBlock | null): PuckBlock[] {
  return blocks.flatMap((original) => {
    const block = change(withFirstNameText(original));
    if (!block) return [];
    const { slots = [], optionalSlots = [] } = spec.blocks[block.type] ?? {};
    const props = { ...block.props };
    for (const slot of [...slots, ...optionalSlots]) {
      if (Array.isArray(props[slot])) props[slot] = mapBlocks(props[slot] as PuckBlock[], spec, change);
    }
    return [{ ...block, props }];
  });
}

const textBlock = (type: 'EmailText' | 'EmailHeading', id: string, text: string, style: unknown): PuckBlock | null =>
  text.trim() ? { type, props: { id, text: text.trim(), style } } : null;
const imageBlock = (id: string, src: string, alt: string, style: unknown): PuckBlock | null =>
  src.trim() ? { type: 'EmailImage', props: { id, src, style: { ...(style as Style), alt } } } : null;

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** A block that shows post data, with that data written into it. Null when it has nothing to show. */
function fixedBlock(block: PuckBlock, post: SentPost): PuckBlock | null {
  const { id, style } = block.props;
  switch (block.type) {
    case 'EmailPostTitle':
      return textBlock('EmailHeading', id, post.title, style);
    case 'EmailExcerpt':
      return textBlock('EmailText', id, post.excerpt, style);
    case 'EmailAuthors':
      return textBlock('EmailText', id, post.byline, style);
    case 'EmailDate':
      return textBlock('EmailText', id, post.publishedAt ? dateFormat.format(post.publishedAt) : '', style);
    case 'EmailReadingTime':
      return textBlock('EmailText', id, post.readingMinutes > 0 ? `${post.readingMinutes} min read` : '', style);
    case 'EmailCategories':
      return textBlock('EmailText', id, post.categories, style);
    case 'EmailCover':
      return imageBlock(id, post.coverUrl, post.title, style);
    case 'EmailReadOnline':
      return null; // an automation email has no web version
    case 'EmailHeader': // without a post, the renderer shows only its picture
      return textBlock('EmailText', id, (block.props.text as string), style);
    default:
      return block;
  }
}

/** Mirrors ARTICLE_HEADER_FIELDS and emailHeaderFieldStyle in apps/web/src/puck/newsletter/article-header.ts. */
const HEADER_FIELDS = [
  ['title', 'EmailPostTitle'],
  ['subtitle', 'EmailExcerpt'],
  ['authors', 'EmailAuthors'],
  ['date', 'EmailDate'],
  ['readingTime', 'EmailReadingTime'],
  ['cover', 'EmailCover'],
] as const;

/**
 * Older layouts keep the post's title, byline and picture as settings of the header or
 * the body block. They become blocks of a section here, as postSections does in the
 * editor (apps/web/src/puck/newsletter/post-sections.ts).
 */
function withHeaderBlocks(email: PuckDocument, post: SentPost): PuckBlock[] {
  const { articleHeader, articleHeaderStyles, articleHeaderImage } = email.root.props as {
    articleHeader?: Record<string, boolean>;
    articleHeaderStyles?: Record<string, Style>;
    articleHeaderImage?: { src: string; alt: string };
  };
  let content = email.content;
  if (!content.some((b) => b.type === 'EmailArticleBody')) {
    const body = { type: 'EmailArticleBody', props: { id: randomUUID(), style: { padding: 24 } } };
    content = [...content.filter((b) => b.type === 'EmailHeader'), body, ...content.filter((b) => b.type === 'EmailFooter')];
  }
  const header = content.find((b) => b.type === 'EmailHeader');
  const body = content.find((b) => b.type === 'EmailArticleBody')!;
  const showMeta = body.props.showMeta !== false;
  const visible: Record<string, boolean> = {
    headerText: true, title: body.props.showTitle !== false, authors: showMeta, readingTime: showMeta, ...articleHeader,
  };
  const parent = (header ?? body).props.style as Style;
  const plain = { padding: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0, background: 'transparent' };
  const intro: (PuckBlock | null)[] = [];
  if (header && visible.headerText) {
    intro.push(textBlock('EmailText', randomUUID(), (header.props.text as string), { ...parent, ...articleHeaderStyles?.headerText, ...plain, borderWidth: 0 }));
  }
  for (const [field, type] of HEADER_FIELDS) {
    if (!visible[field]) continue;
    const style = {
      font: parent.font, color: parent.color, align: parent.align, lineHeight: 1.4,
      fontSize: field === 'title' ? 32 : field === 'subtitle' ? 18 : 14,
      ...(field === 'title' && { weight: 'Bold' }),
      ...(field === 'cover' && { widthMode: 'Fixed', width: 600 }),
      ...articleHeaderStyles?.[field],
      ...plain,
      paddingTop: 6,
    };
    intro.push(
      field === 'cover' && articleHeaderImage
        ? imageBlock(randomUUID(), articleHeaderImage.src, articleHeaderImage.alt, style)
        : fixedBlock({ type, props: { id: randomUUID(), style } }, post),
    );
  }
  const blocks = intro.filter((b) => b !== null);
  const section = blocks.length
    ? [{ type: 'EmailSection', props: { id: randomUUID(), name: 'Masthead', content: blocks, style: parent } }]
    : [];
  return content.flatMap((b) => {
    if (b === header) return section;
    return b === body && !header ? [...section, b] : [b];
  });
}

/** The design's own limit; a post's may be longer. */
const PREVIEW_TEXT_MAX = 300;

/**
 * A sent email as a design of its own, for the renderer that has no post to read from.
 * `email` is the layout that was sent and `postUrl` is where buttons without a link led.
 */
export function sentEmailDesign(input: {
  subject: string;
  preheader: string;
  body: PuckDocument;
  email: PuckDocument;
  post: SentPost;
  postUrl: string | null;
}): { design: NewsletterDesign; previewTextCut: boolean } {
  const { post, email, postUrl } = input;
  const {
    articleHeader: _h, articleHeaderStyles: _s, articleHeaderImage: _i, readOnlinePosition: _r,
    subjectOverride: _o, preheaderOverride: _p, ...root
  } = email.root.props;
  const singleLine = (text: string) => text.replace(/\s+/g, ' ').trim();
  const preheader = singleLine(input.preheader);
  const content = root.layoutVersion === 2 ? email.content : withHeaderBlocks(email, post);
  const design = {
    name: singleLine(post.title).slice(0, 80).toWellFormed() || 'Sent email',
    body: {
      root: input.body.root,
      content: mapBlocks(input.body.content, BODY_SPEC, (block) => {
        if (block.type !== 'BodyButton' || (block.props.href as string).trim()) return block;
        return postUrl ? { ...block, props: { ...block.props, href: postUrl } } : null;
      }),
    },
    email: {
      root: {
        props: {
          ...root,
          layoutVersion: 2,
          subject: singleLine(input.subject),
          preheader: preheader.slice(0, PREVIEW_TEXT_MAX).toWellFormed(),
        },
      },
      content: mapBlocks(content, EMAIL_LAYOUT_SPEC, (block) =>
        block.type === 'EmailArticleBody'
          ? { ...block, props: { ...block.props, showTitle: false, showMeta: false } }
          : fixedBlock(block, post),
      ),
    },
  };
  return { design, previewTextCut: preheader.length > PREVIEW_TEXT_MAX };
}
