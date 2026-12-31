import { check, checkInlineCopy, documentIssues, type BlockSpec, type DocumentSpec } from './puck-document.js';
import { isSafeUrl } from './safe-url.js';
import { checkColumnLayout } from './column-layout.js';
import { checkImageCrop } from './image-crop.js';

type Props = Record<string, unknown>;
type Report = (field: string, message: string) => void;

const isObject = (v: unknown): v is Props =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Every link or image anywhere in a block's props (including nested items
 * and style) must be a safe URL: keys named href/url are links, src/image
 * are images. Mirrors the editor's `contentUrl` used when rendering.
 */
function safeUrls(props: Props, report: Report) {
  const visit = (value: unknown, path: string, depth: number) => {
    if (depth > 6) return;
    if (Array.isArray(value))
      value.forEach((v, i) => visit(v, `${path}.${i}`, depth + 1));
    else if (isObject(value)) {
      for (const [key, v] of Object.entries(value)) {
        const field = path ? `${path}.${key}` : key;
        // Nested blocks are checked as blocks of their own.
        if (
          Array.isArray(v) &&
          v.every(
            (x) =>
              isObject(x) && typeof x.type === 'string' && isObject(x.props),
          )
        )
          continue;
        if (
          typeof v === 'string' &&
          ['href', 'url', 'src', 'image'].includes(key)
        ) {
          const image = key === 'src' || key === 'image';
          if (v.length > 2048) report(field, `${key} is too long`);
          else if (!isSafeUrl(v, { image })) {
            report(
              field,
              image
                ? 'Use an http(s) or site-relative image URL'
                : 'Use an http(s), relative, mailto: or tel: link',
            );
          }
        } else visit(v, field, depth + 1);
      }
    }
  };
  visit(props, '', 0);
}

const block =
  (extra?: (p: Props, r: Report) => void): NonNullable<BlockSpec['check']> =>
  (p, r) => {
    check.object(p, 'style', r);
    safeUrls(p, r);
    extra?.(p, r);
  };

const text = (field: string, max: number) => (p: Props, r: Report) =>
  check.string(p, field, r, max);

const formCompletion = (p: Props, r: Report) => {
  if (p.afterSubmit === undefined) return;
  if (!isObject(p.afterSubmit)) return r('afterSubmit', 'Choose what happens after submission');
  const report: Report = (field, message) => r(`afterSubmit.${field}`, message);
  check.oneOf(p.afterSubmit, 'action', report, ['message', 'page']);
  if (p.afterSubmit.message !== undefined) check.string(p.afterSubmit, 'message', report, 500);
  if (p.afterSubmit.pageId !== undefined) check.string(p.afterSubmit, 'pageId', report, 120);
};

const linkItems = (p: Props, r: Report) => {
  const items = p.items;
  if (!Array.isArray(items) || items.length > 50)
    return r('items', 'items must be a list of at most 50 links');
  items.forEach((item, i) => {
    if (
      !isObject(item) ||
      typeof item.label !== 'string' ||
      typeof item.href !== 'string'
    ) {
      r(`items.${i}`, 'Each link needs a label and href');
    }
  });
};

const FORM_TYPES = [
  'text',
  'email',
  'tel',
  'url',
  'textarea',
  'select',
  'checkbox',
  'multi-select',
];

const formId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

const choiceLimit = (value: unknown): boolean =>
  value === undefined ||
  (typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 30);

const namedFormItems = (
  value: unknown[],
  key: 'title' | 'label',
  maxLength: number,
) =>
  value.every(
    (item) =>
      isObject(item) &&
      formId(item.id) &&
      typeof item[key] === 'string' &&
      item[key].length <= maxLength &&
      (key !== 'label' || item.icon === undefined || formId(item.icon)),
  ) && new Set(value.map((item) => (item as Props).id)).size === value.length;

/** Same limits as the editor's validFormFields (30 fields, stable ids). */
const formFields = (p: Props, r: Report) => {
  const fields = p.fields;
  if (!Array.isArray(fields) || fields.length > 30)
    return r('fields', 'A form can have at most 30 fields');
  const ids = new Set<string>();
  fields.forEach((f, i) => {
    const ok =
      isObject(f) &&
      formId(f.id) &&
      !ids.has(f.id) &&
      FORM_TYPES.includes(f.type as string) &&
      typeof f.label === 'string' &&
      f.label.length <= 120 &&
      (f.showLabel === undefined || typeof f.showLabel === 'boolean') &&
      typeof f.placeholder === 'string' &&
      f.placeholder.length <= 300 &&
      typeof f.required === 'boolean' &&
      ['full', 'half'].includes(f.width as string) &&
      Array.isArray(f.options) &&
      f.options.length <= 30 &&
      f.options.every((o) => typeof o === 'string' && o.length <= 150) &&
      (f.stepId === undefined || formId(f.stepId)) &&
      (f.helpText === undefined ||
        (typeof f.helpText === 'string' && f.helpText.length <= 300)) &&
      (f.choices === undefined ||
        (Array.isArray(f.choices) &&
          f.choices.length <= 30 &&
          namedFormItems(f.choices, 'label', 150))) &&
      choiceLimit(f.minChoices) &&
      choiceLimit(f.maxChoices) &&
      !(
        typeof f.minChoices === 'number' &&
        typeof f.maxChoices === 'number' &&
        f.minChoices > f.maxChoices
      );
    if (!ok)
      r(
        `fields.${i}`,
        'Each field needs a unique id, a known type, label, placeholder, required, width and options',
      );
    if (isObject(f) && typeof f.id === 'string') ids.add(f.id);
  });
};

const processSteps = (p: Props, r: Report) => {
  const steps = p.steps;
  const ok =
    Array.isArray(steps) &&
    steps.length <= 12 &&
    steps.every(
      (s) =>
        isObject(s) &&
        typeof s.title === 'string' &&
        s.title.length <= 200 &&
        typeof s.description === 'string' &&
        s.description.length <= 2000 &&
        ['message', 'design', 'launch', 'number'].includes(s.icon as string),
    );
  if (!ok)
    r('steps', 'Use at most 12 steps, each with a title, description and icon');
  check.object(p, 'options', r);
};

/** Mirrors validTestimonials in apps/web/src/puck/website/testimonials-model.ts. */
const testimonials = (p: Props, r: Report) => {
  const items = p.items;
  if (!Array.isArray(items) || items.length > 30)
    return r('items', 'Use at most 30 testimonials');
  items.forEach((item, i) => {
    const ok =
      isObject(item) &&
      typeof item.quote === 'string' &&
      item.quote.length <= 5000 &&
      ['name', 'role'].every(
        (k) => typeof item[k] === 'string' && (item[k] as string).length <= 200,
      ) &&
      ['image', 'logo'].every((k) => typeof item[k] === 'string');
    if (!ok)
      return r(
        `items.${i}`,
        'Each testimonial needs a quote (up to 5,000 characters), name, role, image and logo',
      );
    // image is checked by safeUrls; logo isn't one of its keys.
    const logo = (item as Props).logo as string;
    if (logo.length > 2048 || !isSafeUrl(logo, { image: true }))
      r(`items.${i}.logo`, 'Use an http(s) or site-relative image URL');
  });
  check.object(p, 'theme', r);
  check.object(p, 'settings', r);
};

const RICH_TEXT_MAX = 100_000;

/**
 * Website pages, the shared header/footer and the article layout. Mirrors
 * the editor's `validDocument` (workspace-model.ts) and `validBuilderProps`,
 * plus safe-URL checks on every link and image.
 */
export const WEBSITE_SPEC: DocumentSpec = {
  name: 'Page',
  maxDepth: 20,
  maxBlocks: 2000,
  root: (props, report) => {
    for (const [key, spec] of [['signInModal', SIGN_IN_MODAL_SPEC], ['myAccount', ACCOUNT_PAGE_SPEC]] as const) {
      if (props[key] === undefined) continue;
      for (const issue of documentIssues(props[key], spec))
        report([key, ...issue.path].join('.'), issue.message);
    }
  },
  allowZones: true,
  optionalSlots: ['content', 'left', 'right'],
  blocks: {
    Section: { slots: ['content'], check: block() },
    Container: { slots: ['content'], check: block() },
    Columns: { slots: ['content'], check: block((p, r) => checkColumnLayout(p, r)) },
    Slide: { slots: ['content'], check: block() },
    Carousel: {
      slots: ['content'],
      check: block((p, r) => {
        check.object(p, 'query', r);
        check.object(p, 'settings', r);
        if (!Array.isArray(p.videos)) r('videos', 'videos must be a list');
      }),
    },
    ArticleByline: { slots: ['content'], check: block() },
    Heading: { check: block(checkInlineCopy) },
    Text: {
      check: block((p, r) => {
        checkInlineCopy(p, r);
        if (p.accentColor !== undefined) check.string(p, 'accentColor', r, 32);
      }),
    },
    Divider: { check: block((p, r) => {
      if (p.label !== undefined) check.string(p, 'label', r, 80);
    }) },
    Image: { check: block((p, r) => {
      text('src', 2048)(p, r);
      if (p.href !== undefined) text('href', 2048)(p, r);
      if (p.loading !== undefined && p.loading !== 'eager' && p.loading !== 'lazy') {
        r('loading', 'Choose eager or lazy image loading');
      }
      checkImageCrop(p, r, false);
    }) },
    Logo: {
      check: block(
        (p, r) => (text('src', 2048)(p, r), text('href', 2048)(p, r)),
      ),
    },
    Button: { check: block() },
    Account: { check: block((p, r) => {
      text('signInLabel', 120)(p, r);
      text('accountLabel', 120)(p, r);
      check.boolean(p, 'iconOnly', r);
    }) },
    Menu: { check: block(linkItems) },
    SocialLinks: { check: block(linkItems) },
    Posts: { check: block((p, r) => check.object(p, 'query', r)) },
    SubscribeForm: { check: block(formCompletion) },
    SitePart: {
      check: block((p, r) => check.oneOf(p, 'part', r, ['header', 'footer'])),
    },
    Testimonials: { check: block(testimonials) },
    TeamCarousel: {
      check: block((p, r) => {
        if (!Array.isArray(p.items) || p.items.length > 30) {
          r('items', 'Use at most 30 team members');
        } else {
          p.items.forEach((item, i) => {
            if (!isObject(item)) return r(`items.${i}`, 'Expected a team member');
            const reportItem: Report = (field, message) =>
              r(`items.${i}.${field}`, message);
            check.string(item, 'name', reportItem, 120);
            check.string(item, 'role', reportItem, 160);
            check.string(item, 'image', reportItem, 2048);
          });
        }
        const start = p.startingMember;
        if (typeof start !== 'number' || !Number.isInteger(start) || start < 1 || start > 30)
          r('startingMember', 'Use a whole number from 1 to 30');
      }),
    },
    ProcessSteps: { check: block(processSteps) },
    Form: {
      check: block((p, r) => {
        formFields(p, r);
        formCompletion(p, r);
        if (p.formMode !== undefined)
          check.oneOf(p, 'formMode', r, ['single-step', 'multi-step']);
        const steps = p.formSteps;
        if (
          steps !== undefined &&
          (!Array.isArray(steps) ||
            steps.length < 1 ||
            steps.length > 12 ||
            !namedFormItems(steps, 'title', 120) ||
            steps.some(
              (step) =>
                isObject(step) &&
                step.description !== undefined &&
                (typeof step.description !== 'string' ||
                  step.description.length > 300),
            ))
        )
          r(
            'formSteps',
            'Use 1 to 12 steps with unique IDs, titles and optional descriptions up to 300 characters',
          );
        check.oneOf(p, 'layout', r, ['stacked', 'two-column']);
        check.object(p, 'theme', r);
        check.string(p, 'submitLabel', r, 120);
        for (const key of [
          'chipStyle',
          'stepButtonStyle',
          'stepProgress',
          'stepButtons',
          'stepHeading',
        ])
          if (p[key] !== undefined) check.object(p, key, r);
        if (isObject(p.stepButtons)) {
          for (const key of ['backLabel', 'nextLabel'])
            if (p.stepButtons[key] !== undefined)
              check.string(
                p.stepButtons,
                key,
                (field, message) => r(`stepButtons.${field}`, message),
                120,
              );
        }
      }),
    },
    RichText: {
      check: block((p, r) => {
        check.string(p, 'html', r, RICH_TEXT_MAX);
        check.string(p, 'accentColor', r, 32);
      }),
    },
    // Rendered in a sandboxed frame by the website; only sizes are limited here.
    CustomHtml: {
      check: block((p, r) => {
        check.string(p, 'html', r, RICH_TEXT_MAX);
        check.string(p, 'css', r, 30_000);
        for (const f of ['frameHeight', 'mobileHeight']) {
          if (typeof p[f] !== 'number' || !Number.isFinite(p[f]))
            r(f, `${f} must be a number`);
        }
      }),
    },
    ArticleBreadcrumbs: { check: block() },
    ArticleExcerpt: { check: block() },
    ArticleAuthors: { check: block() },
    ArticleShare: { check: block() },
    ArticleTitle: { check: block() },
    ArticleMeta: { check: block() },
    ArticleCover: { check: block() },
    ArticleBody: { check: block() },
  },
};

// The shared header carries the modal alongside the site's colors and fonts.
// Validate its own document without allowing recursive site parts or modals.
const SIGN_IN_MODAL_SPEC: DocumentSpec = {
  ...WEBSITE_SPEC,
  name: 'Sign-in modal',
  allowZones: false,
  root: (props, report) => {
    if (props.signInModal !== undefined) report('signInModal', 'A modal cannot contain another modal');
    if (props.myAccount !== undefined) report('myAccount', 'A modal cannot contain an account page');
    check.object(props, 'appearance', report);
    if (!isObject(props.appearance)) return;
    for (const key of ['width', 'padding', 'gap', 'radius', 'borderWidth', 'opacity'])
      if (!Number.isFinite(props.appearance[key])) report(`appearance.${key}`, 'Use a number');
    // Saved only once a side has been changed; until then every side uses `padding`.
    for (const key of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'])
      if (props.appearance[key] !== undefined && !Number.isFinite(props.appearance[key]))
        report(`appearance.${key}`, 'Use a number');
    for (const key of ['background', 'borderColor', 'backdrop'])
      if (typeof props.appearance[key] !== 'string' || !/^#[\da-f]{6}$/i.test(props.appearance[key]))
        report(`appearance.${key}`, 'Use a six-digit hex color');
  },
  blocks: {
    ...Object.fromEntries(Object.entries(WEBSITE_SPEC.blocks).filter(([type]) => type !== 'SitePart')),
    SubscriberSignInForm: {
      check: (props, report, { depth }) => {
        if (depth !== 0) report('id', 'Keep the sign-in form at the top level of the modal');
        block()(props, report, { depth });
        check.string(props, 'placeholder', report, 254);
        check.string(props, 'label', report, 120);
        check.boolean(props, 'compact', report);
        check.boolean(props, 'showIcon', report);
        check.oneOf(props, 'layout', report, ['auto', 'inline', 'stacked']);
        if (props.icon !== undefined && (typeof props.icon !== 'string' ||
          props.icon.length > 2048 || !isSafeUrl(props.icon, { image: true })))
          report('icon', 'Use an http(s) or site-relative image URL');
      },
    },
  },
  whole: (doc, report) => {
    if (doc.content.filter(({ type }) => type === 'SubscriberSignInForm').length !== 1)
      report(['content'], 'A sign-in modal needs exactly one sign-in form');
  },
};

// Only the layout is saved. Subscriber details and the selected preview tier stay in the editor.
const ACCOUNT_PAGE_SPEC: DocumentSpec = {
  ...WEBSITE_SPEC,
  name: 'My account',
  allowZones: false,
  root: (props, report) => {
    for (const key of ['myAccount', 'signInModal'])
      if (props[key] !== undefined) report(key, 'Keep shared layouts outside the account page');
  },
  blocks: {
    ...WEBSITE_SPEC.blocks,
    AccountPanel: {
      check: (props, report, { depth }) => {
        if (depth !== 0) report('id', 'Keep the account panel at the top level of the page');
        block()(props, report, { depth });
        check.object(props, 'labels', report);
        check.object(props, 'design', report);
        if (isObject(props.labels)) {
          for (const key of ['profile', 'name', 'email', 'subscription', 'plan', 'status', 'emails', 'unsubscribe', 'cancel', 'signOut'])
            check.string(props.labels, key, (field, message) => report(`labels.${field}`, message), 120);
        }
        if (isObject(props.design)) {
          for (const key of ['headingSize', 'sectionGap', 'buttonRadius', 'buttonSize'])
            if (!Number.isFinite(props.design[key])) report(`design.${key}`, 'Use a number');
          for (const key of ['headingColor', 'labelColor', 'dividerColor', 'buttonBackground', 'buttonColor', 'actionColor']) {
            const color = props.design[key];
            if (typeof color !== 'string' || !/^#[\da-f]{6}(?:ff)?$/i.test(color))
              report(`design.${key}`, 'Use a hex color');
          }
        }
      },
    },
  },
  whole: (doc, report) => {
    if (doc.content.filter(({ type }) => type === 'AccountPanel').length !== 1)
      report(['content'], 'My account needs exactly one account panel');
  },
};
