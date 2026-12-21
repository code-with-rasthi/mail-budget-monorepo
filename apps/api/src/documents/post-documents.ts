import { check, type BlockSpec, type DocumentSpec } from './puck-document.js';
import { isSafeUrl } from './safe-url.js';
import { checkColumnLayout } from './column-layout.js';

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
type ReportStyle = Parameters<Check>[1];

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
    BodyList: {
      check: styled((p, r) => check.string(p, 'html', r, RICH_TEXT_MAX)),
    },
    BodyHeading: {
      check: (p, r) => {
        check.object(p, 'style', r);
        check.string(p, 'html', r, RICH_TEXT_MAX);
        check.oneOf(p, 'level', r, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
      },
    },
    BodyImage: {
      check: (p, r) => {
        check.object(p, 'style', r);
        url('src', true)(p, r);
        check.string(p, 'alt', r, 1000);
      },
    },
    BodyVideo: {
      check: styled((p, r) => {
        check.string(p, 'url', r, 2048);
        check.string(p, 'thumbnail', r, 2048);
        if (p.thumbnail) url('thumbnail', true)(p, r);
        check.string(p, 'title', r, 200);
      }),
    },
    BodyButton: {
      check: (p, r) => {
        check.object(p, 'style', r);
        check.string(p, 'label', r, 200);
        url('href', false)(p, r);
      },
    },
    BodyDivider: { check: styled((p, r) => {
      if (p.label !== undefined) check.string(p, 'label', r, 80);
    }) },
    BodyColumns: {
      slots: ['left', 'right'],
      optionalSlots: ['third', 'fourth'],
      check: styled((p, r) => {
        checkColumnLayout(p, r, true);
        if (p.stackOnMobile !== undefined) check.boolean(p, 'stackOnMobile', r);
      }),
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
    if (p.canvasColor !== undefined) check.string(p, 'canvasColor', r, 7);
    if (p.readOnlinePosition !== undefined)
      check.oneOf(p, 'readOnlinePosition', r, ['top', 'bottom']);
    const headerFields = [
      'headerText', 'title', 'subtitle', 'readingTime',
      'date', 'authors', 'cover', 'readOnline',
    ];
    if (p.articleHeaderImage !== undefined) {
      check.object(p, 'articleHeaderImage', r);
      const image = p.articleHeaderImage as Record<string, unknown> | null;
      if (image) {
        const report: ReportStyle = (field, message) => r('articleHeaderImage.' + field, message);
        if (image.src === '') check.string(image, 'src', report, 2048);
        else url('src', true)(image, report);
        check.string(image, 'alt', report, 1000);
      }
    }
    if (p.articleHeader !== undefined) {
      check.object(p, 'articleHeader', r);
      const header = p.articleHeader as Record<string, unknown> | null;
      for (const field of headerFields) {
        if (header?.[field] !== undefined)
          check.boolean(header, field, (_field, message) => r('articleHeader.' + field, message));
      }
    }
    if (p.articleHeaderStyles !== undefined) {
      check.object(p, 'articleHeaderStyles', r);
      const styles = p.articleHeaderStyles as Record<string, unknown> | null;
      for (const field of headerFields) {
        if (styles?.[field] === undefined) continue;
        const report: ReportStyle = (property, message) =>
          r(`articleHeaderStyles.${field}.${property}`, message);
        check.object(styles, field, (_property, message) => r('articleHeaderStyles.' + field, message));
        const style = styles[field] as Record<string, unknown> | null;
        if (!style) continue;
        for (const [name, max] of [['font', 40], ['color', 7], ['weight', 12], ['align', 8]] as const) {
          if (style[name] !== undefined) check.string(style, name, report, max);
        }
        for (const name of ['fontSize', 'lineHeight', 'letterSpacing', 'width', 'radius']) {
          if (style[name] !== undefined && !Number.isFinite(style[name]))
            report(name, 'Use a finite number');
        }
      }
    }
  },
  blocks: {
    EmailHeader: {
      check: styled((p, r) => check.string(p, 'text', r, RICH_TEXT_MAX)),
    },
    EmailText: {
      check: styled((p, r) => {
        check.string(p, 'text', r, RICH_TEXT_MAX);
        if (p.inlineContent === undefined) return;
        check.object(p, 'inlineContent', r);
        if (p.inlineContent && typeof p.inlineContent === 'object' && !Array.isArray(p.inlineContent))
          check.string(p.inlineContent as Record<string, unknown>, 'html',
            (field, message) => r(`inlineContent.${field}`, message), RICH_TEXT_MAX);
      }),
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
    EmailDivider: { check: styled((p, r) => {
      if (p.label !== undefined) check.string(p, 'label', r, 80);
    }) },
    EmailFooter: {
      optionalSlots: ['social'],
      check: styled((p, r) => {
        if (
          Array.isArray(p.social) &&
          p.social.some(
            (child: unknown) =>
              !child ||
              typeof child !== 'object' ||
              !('type' in child) ||
              child.type !== 'EmailSocialLinks',
          )
        )
          r('social', 'Only Social Links blocks can be placed alongside the footer logo');
        check.string(p, 'text', r, RICH_TEXT_MAX);
        check.string(p, 'unsubscribeLabel', r, 200);
        // The sender fills in {{unsubscribe_url}} per recipient.
        if (p.unsubscribeUrl !== '{{unsubscribe_url}}')
          url('unsubscribeUrl', false)(p, r);
      }),
    },
    EmailColumns: {
      slots: ['left', 'right'],
      optionalSlots: ['third', 'fourth'],
      check: styled((p, r) => {
        checkColumnLayout(p, r, true);
        if (
          p.leftWidth !== undefined &&
          (typeof p.leftWidth !== 'number' ||
            !Number.isFinite(p.leftWidth) ||
            p.leftWidth < 15 ||
            p.leftWidth > 85)
        )
          r('leftWidth', 'Use a left column width between 15 and 85 percent');
        if (p.stackOnMobile !== undefined) check.boolean(p, 'stackOnMobile', r);
      }),
    },
    EmailSocialLinks: {
      check: styled((p, r) => {
        check.oneOf(p, 'display', r, ['Icons only', 'Text only', 'Icon + text']);
        check.oneOf(p, 'iconTone', r, ['Dark', 'Light']);
        if (
          typeof p.iconSize !== 'number' ||
          !Number.isFinite(p.iconSize) ||
          p.iconSize < 12 ||
          p.iconSize > 40
        )
          r('iconSize', 'Use an icon size between 12 and 40 pixels');
        check.object(p, 'profiles', r);
        const profiles = p.profiles;
        if (profiles && typeof profiles === 'object' && !Array.isArray(profiles)) {
          const names = ['instagram', 'facebook', 'linkedin', 'tiktok', 'x'];
          for (const [key, value] of Object.entries(profiles)) {
            if (!names.includes(key)) r('profiles', 'Use the supported social platforms');
            else if (typeof value !== 'string' || value.length > 2048)
              r(`profiles.${key}`, 'Use a link of at most 2048 characters');
          }
        }
      }),
    },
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
