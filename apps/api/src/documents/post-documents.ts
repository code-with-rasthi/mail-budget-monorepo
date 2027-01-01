import { check, checkInlineCopy, type BlockSpec, type DocumentSpec, type PuckBlock, type PuckDocument } from './puck-document.js';
import { isSafeUrl, socialProfileKeys } from './safe-url.js';
import { checkColumnLayout } from './column-layout.js';
import { checkImageCrop } from './image-crop.js';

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

function checkBannerStyle(props: Record<string, unknown>, report: ReportStyle) {
  if (props.bannerStyle === undefined) return;
  check.object(props, 'bannerStyle', report);
  if (!props.bannerStyle || typeof props.bannerStyle !== 'object' || Array.isArray(props.bannerStyle)) return;
  const box = props.bannerStyle as Record<string, unknown>;
  const at: ReportStyle = (key, message) => report('bannerStyle.' + key, message);
  if (box.paddingUnit !== undefined) check.oneOf(box, 'paddingUnit', at, ['px', 'rem', '%']);
  if (box.paddingLinked !== undefined) check.boolean(box, 'paddingLinked', at);
  if (box.borderColor !== undefined && (typeof box.borderColor !== 'string' || !/^#[\da-f]{6}(?:ff)?$/i.test(box.borderColor)))
    at('borderColor', 'Use a hex color');
  const paddingLimit = box.paddingUnit === '%' ? 100 : box.paddingUnit === 'rem' ? 5 : 80;
  for (const [fields, max] of [
    [['padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'], paddingLimit],
    [['borderWidth', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'], 12],
    [['radius'], 40],
  ] as const) {
    for (const field of fields) {
      const value = box[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max))
        at(field, `Use a number from 0 to ${max}`);
    }
  }
}

function checkMasthead(props: Record<string, unknown>, report: ReportStyle) {
  if (props.masthead === undefined) return;
  check.object(props, 'masthead', report);
  if (!props.masthead || typeof props.masthead !== 'object' || Array.isArray(props.masthead)) return;
  const masthead = props.masthead as Record<string, unknown>;
  const at: ReportStyle = (key, message) => report('masthead.' + key, message);
  check.oneOf(masthead, 'mode', at, ['photo', 'color']);
  check.oneOf(masthead, 'logoSource', at, ['publication', 'custom', 'none']);
  check.oneOf(masthead, 'logoAlign', at, ['left', 'center', 'right']);
  check.boolean(masthead, 'showLine', at);
  for (const field of ['backgroundColor', 'tintColor']) {
    const color = masthead[field];
    if (typeof color !== 'string' || !/^#[\da-f]{6}(?:ff)?$/i.test(color)) at(field, 'Use a hex color');
  }
  for (const [field, min, max] of [['strength', 0, 100], ['logoSize', 16, 96]] as const) {
    const value = masthead[field];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) at(field, `Use a number from ${min} to ${max}`);
  }
  for (const field of ['logoSrc', 'lineLogoSrc']) {
    url(field, true)(masthead, at);
  }
  check.string(masthead, 'logoAlt', at, 1000);
  check.string(masthead, 'lineLogoAlt', at, 1000);
  check.string(masthead, 'words', at, 80);
}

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
        if (p.href !== undefined) url('href', false)(p, r);
        checkImageCrop(p, r);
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

export function visibleEmailBlocks(email: PuckDocument) {
  const root = email.root.props;
  return root.showHeader === false && root.headerSectionId
    ? email.content.filter((item) => item.type !== 'EmailSection' || item.props.id !== root.headerSectionId)
    : email.content;
}

export function hasUnsubscribe(blocks: PuckBlock[]): boolean {
  return blocks.some(({ type, props }) => {
    if (type === 'EmailUnsubscribe' || type === 'EmailFooter') return true;
    if (type === 'EmailSection' || type === 'EmailContainer')
      return Array.isArray(props.content) && hasUnsubscribe(props.content as PuckBlock[]);
    if (type !== 'EmailColumns') return false;
    const widths = (props.columnLayout as { desktop?: number[] } | undefined)?.desktop;
    return ['left', 'right', 'third', 'fourth'].slice(0, widths?.length ?? 2)
      .some((key) => Array.isArray(props[key]) && hasUnsubscribe(props[key] as PuckBlock[]));
  });
}

const linkWidget = styled((p, report) => {
  if (p.label !== undefined) check.string(p, 'label', report, 200);
  if (p.url !== undefined || p.href !== undefined || p.unsubscribeUrl !== undefined)
    report('url', 'This link is supplied automatically');
});

/**
 * A post's email sections, widgets and shared Article Content slot. Mirrors
 * the newsletter block registry in apps/web/src/puck/newsletter/model.ts.
 */
export const EMAIL_LAYOUT_SPEC: DocumentSpec = {
  name: 'Email layout',
  maxDepth: 8,
  maxBlocks: 200,
  root: (p, r) => {
    for (const field of ['subject', 'preheader', 'title']) {
      if (p[field] !== undefined) check.string(p, field, r, 300);
    }
    if (p.layoutVersion !== undefined && p.layoutVersion !== 2) r('layoutVersion', 'Unknown email layout version');
    if (p.headerSectionId !== undefined) check.string(p, 'headerSectionId', r, 100);
    if (p.headerImageId !== undefined) check.string(p, 'headerImageId', r, 100);
    if (p.showHeader !== undefined) check.boolean(p, 'showHeader', r);
    if (p.canvasColor !== undefined) check.string(p, 'canvasColor', r, 9);
    if (p.subjectOverride !== undefined) check.string(p, 'subjectOverride', r, 200);
    if (p.preheaderOverride !== undefined) check.string(p, 'preheaderOverride', r, 1000);
    if (p.emailAppearance !== undefined) {
      check.object(p, 'emailAppearance', r);
      const appearance = p.emailAppearance as Record<string, unknown> | null;
      const swatches = appearance?.colors;
      if (!Array.isArray(swatches) || swatches.length > 24) {
        r('emailAppearance.colors', 'Use up to 24 email color swatches');
      } else {
        const hex = /^#[\da-f]{6}$/i;
        const sources = new Set<string>();
        swatches.forEach((swatch, index) => {
          if (!swatch || typeof swatch.source !== 'string' || typeof swatch.value !== 'string' ||
              !hex.test(swatch.source) || !hex.test(swatch.value) || sources.has(swatch.source.toUpperCase())) {
            r(`emailAppearance.colors.${index}`, 'Use a unique hex source and a hex color');
          } else sources.add(swatch.source.toUpperCase());
        });
      }
      if (appearance && typeof appearance === 'object') for (const key of ['headingFont', 'bodyFont']) {
        if (appearance[key] !== undefined) check.oneOf(appearance, key,
          (_, message) => r(`emailAppearance.${key}`, message),
          ['Arial', 'Verdana', 'Georgia', 'Times New Roman', 'Courier New', 'Outfit']);
      }
    }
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
        for (const [name, max] of [['font', 40], ['color', 9], ['weight', 12], ['align', 8]] as const) {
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
    EmailSection: {
      slots: ['content'],
      check: styled((_p, report, { depth }) => {
        if (depth) report('type', 'Email sections must be at the top level');
      }),
    },
    EmailContainer: { slots: ['content'], check: styled() },
    EmailSpacer: {
      check: styled((p, report) => {
        if (typeof p.size !== 'number' || !Number.isFinite(p.size) || p.size < 1 || p.size > 200)
          report('size', 'Use a spacer from 1 to 200 pixels');
      }),
    },
    EmailHeading: { check: styled(checkInlineCopy) },
    EmailPostTitle: { check: styled() },
    EmailExcerpt: { check: styled() },
    EmailAuthors: { check: styled() },
    EmailDate: { check: styled() },
    EmailReadingTime: { check: styled() },
    EmailCategories: { check: styled() },
    EmailCover: { check: styled() },
    EmailReadOnline: { check: linkWidget },
    EmailPublicationLogo: { check: styled() },
    EmailPublicationName: { check: styled() },
    EmailAddress: { check: styled() },
    EmailCopyright: { check: styled() },
    EmailBrand: { check: styled() },
    EmailUnsubscribe: { check: linkWidget },
    EmailHeader: {
      check: styled((p, r) => { check.string(p, 'text', r, RICH_TEXT_MAX); checkMasthead(p, r); }),
    },
    EmailText: { check: styled(checkInlineCopy) },
    EmailImage: { check: styled((p, r) => {
      url('src', true)(p, r);
      if (p.href !== undefined) url('href', false)(p, r);
      checkImageCrop(p, r);
      checkMasthead(p, r);
      checkBannerStyle(p, r);
    }) },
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
          for (const [key, value] of Object.entries(profiles)) {
            if (!socialProfileKeys.has(key)) r('profiles', 'Use the supported social platforms');
            else if (typeof value !== 'string' || value.length > 2048)
              r(`profiles.${key}`, 'Use a link of at most 2048 characters');
            else if (!isSafeUrl(value))
              r(`profiles.${key}`, 'Use a valid profile URL');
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
            'Place Article Content at the top level of the email',
          );
      }),
    },
  },
  whole: (doc, report) => {
    const bodies = doc.content.filter(
      (b) => b.type === 'EmailArticleBody',
    ).length;
    if (bodies > 1)
      report(['content'], 'Use Article Content only once');
  },
};

export const EMPTY_BODY = { root: { props: {} }, content: [] };
