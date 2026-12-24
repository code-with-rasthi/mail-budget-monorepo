import { z } from 'zod';
import type { FieldError } from '../common/errors.js';
import {
  documentIssues,
  documentSchema,
  type PuckDocument,
} from '../documents/puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC, hasUnsubscribe, visibleEmailBlocks } from '../documents/post-documents.js';

/** A newsletter template: starter body for new posts plus the email layout around it. */
export interface NewsletterDesign {
  name: string;
  body: PuckDocument;
  email: PuckDocument;
}

export const TEMPLATE_SCHEMA_VERSION = 1;
export const MAX_TEMPLATES_PER_PUBLICATION = 100;

export const designName = z
  .string()
  .trim()
  .min(1, 'Enter a template name')
  .max(80);

/** Structure only: what autosaved drafts must satisfy (work in progress is fine). */
export const designSchema = z
  .object({
    name: designName,
    body: documentSchema(BODY_SPEC),
    email: documentSchema(EMAIL_LAYOUT_SPEC),
  })
  .strict();

/**
 * What a saved version must also satisfy, as the editor's `validateDesign`:
 * exactly one Article Content block and an unsubscribe widget (or a legacy footer).
 */
export function saveProblems(design: NewsletterDesign): FieldError[] {
  const problems: FieldError[] = [];
  for (const [field, doc, spec] of [
    ['body', design.body, BODY_SPEC],
    ['email', design.email, EMAIL_LAYOUT_SPEC],
  ] as const) {
    for (const issue of documentIssues(doc, spec)) {
      problems.push({
        path: [field, ...issue.path].join('.'),
        message: issue.message,
      });
    }
  }
  if (problems.length) return problems;
  const top = design.email.content;
  if (top.filter((b) => b.type === 'EmailArticleBody').length !== 1) {
    problems.push({
      path: 'email',
      message: 'Include Article Content exactly once in the email layout',
    });
  }
  if (!hasUnsubscribe(visibleEmailBlocks(design.email))) {
    problems.push({
      path: 'email',
      message: 'Add an Unsubscribe widget to the email layout',
    });
  }
  return problems;
}

/**
 * Whether two designs are the same, ignoring key order and the editor's
 * empty `readOnly`/`zones` objects and root id, like the editor's sameDesign.
 */
export function sameDesign(a: NewsletterDesign, b: NewsletterDesign): boolean {
  return canonical(comparable(a)) === canonical(comparable(b));
}

function comparable(design: NewsletterDesign) {
  const doc = (d: PuckDocument) => {
    const { id: _id, ...props } = (d.root?.props ?? {}) as Record<
      string,
      unknown
    >;
    return { ...d, root: { ...d.root, props } };
  };
  return {
    name: design.name.trim(),
    body: doc(design.body),
    email: doc(design.email),
  };
}

/** Stable JSON for comparing documents (sorted keys, empty readOnly/zones dropped). */
export function canonical(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalize);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v)
          .filter(
            ([k, x]) =>
              !(
                ['readOnly', 'zones'].includes(k) &&
                x &&
                typeof x === 'object' &&
                !Object.keys(x).length
              ),
          )
          .sort(([x], [y]) => x.localeCompare(y))
          .map(([k, x]) => [k, normalize(x)]),
      );
    }
    return v;
  };
  return JSON.stringify(normalize(value));
}
