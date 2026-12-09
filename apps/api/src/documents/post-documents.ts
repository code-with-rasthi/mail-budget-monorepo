import { check, type BlockSpec, type DocumentSpec } from './puck-document.js';
import { isSafeUrl } from './safe-url.js';

const RICH_TEXT_MAX = 100_000;

const url =
  (field: string, image: boolean) =>
  (props: Record<string, unknown>, report: (f: string, m: string) => void) => {
    const v = props[field];
    if (typeof v !== 'string') report(field, `${field} must be text`);
    else if (v.length > 2048) report(field, `${field} is too long`);
    else if (!isSafeUrl(v, { image })) {
      report(
        field,
        image
          ? 'Use an http(s) or site-relative image URL'
          : 'Use an http(s), relative, mailto: or tel: link',
      );
    }
  };

type Check = NonNullable<BlockSpec['check']>;

/** Every editor block carries a style object; run `extra` after checking it. */
const styled =
  (extra?: Check): Check =>
  (p, r, ctx) => {
    check.object(p, 'style', r);
    if (p.style !== null && typeof p.style === 'object') extra?.(p, r, ctx);
  };

/**
 * The shared article body: what the website article layout and the email's
 * Newsletter body block both render. Mirrors `validBody` in
 * apps/web/src/content/library.ts (types, ids, 8 levels, 400 blocks).
 */
export const BODY_SPEC: DocumentSpec = {
  name: 'Body',
  maxDepth: 8,
  maxBlocks: 400,
  blocks: {
    BodyText: {
      check: (p, r) => {
        check.object(p, 'style', r);
        check.string(p, 'html', r, RICH_TEXT_MAX);
      },
    },
    BodyHeading: {
      check: (p, r) => {
        check.object(p, 'style', r);
        check.string(p, 'html', r, RICH_TEXT_MAX);
        check.oneOf(p, 'level', r, ['h2', 'h3']);
      },
    },
    BodyImage: {
      check: (p, r) => {
        check.object(p, 'style', r);
        url('src', true)(p, r);
        check.string(p, 'alt', r, 1000);
      },
    },
    BodyButton: {
      check: (p, r) => {
        check.object(p, 'style', r);
        check.string(p, 'label', r, 200);
        url('href', false)(p, r);
      },
    },
    BodyDivider: { check: (p, r) => check.object(p, 'style', r) },
    BodyColumns: {
      slots: ['left', 'right'],
      check: (p, r) => check.object(p, 'style', r),
    },
    BodyContainer: {
      slots: ['content'],
      check: (p, r) => check.object(p, 'style', r),
    },
  },
};

/**
 * A post's email layout (header, Newsletter body placement, footer). Mirrors
 * the newsletter block registry in apps/web/src/puck/newsletter/model.ts.
 */
export const EMAIL_LAYOUT_SPEC: DocumentSpec = {
  name: 'Email layout',
  maxDepth: 4,
  maxBlocks: 200,
  root: (p, r) => {
    for (const field of ['subject', 'preheader', 'title']) {
      if (p[field] !== undefined) check.string(p, field, r, 300);
    }
  },
  blocks: {
    EmailHeader: {
      check: styled((p, r) => check.string(p, 'text', r, RICH_TEXT_MAX)),
    },
    EmailText: {
      check: styled((p, r) => check.string(p, 'text', r, RICH_TEXT_MAX)),
    },
    EmailImage: { check: styled(url('src', true)) },
    // The editor keeps the button's label and link in its style.
    EmailButton: {
      check: styled((p, r) => {
        const style = p.style as Record<string, unknown>;
        if (style.url !== undefined)
          url('url', false)(style, (_f, m) => r('style.url', m));
      }),
    },
    EmailDivider: { check: styled() },
    EmailFooter: {
      check: styled((p, r) => {
        check.string(p, 'text', r, RICH_TEXT_MAX);
        check.string(p, 'unsubscribeLabel', r, 200);
        // The sender fills in {{unsubscribe_url}} per recipient.
        if (p.unsubscribeUrl !== '{{unsubscribe_url}}')
          url('unsubscribeUrl', false)(p, r);
      }),
    },
    EmailColumns: { slots: ['left', 'right'], check: styled() },
    EmailArticleBody: {
      check: styled((p, r, { depth }) => {
        check.boolean(p, 'showTitle', r);
        check.boolean(p, 'showMeta', r);
        if (depth > 0)
          r(
            'type',
            'The Newsletter body block must be at the top level, not inside columns',
          );
      }),
    },
  },
  whole: (doc, report) => {
    const bodies = doc.content.filter(
      (b) => b.type === 'EmailArticleBody',
    ).length;
    if (bodies > 1)
      report(['content'], 'Use the Newsletter body block only once');
  },
};

export const EMPTY_BODY = { root: { props: {} }, content: [] };
