import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import type { FieldError } from '../common/errors.js';
import type { AuthorStatus, PostStatus } from '../generated/prisma/client.js';

/** The versioned email document owns overrides. Older issues use post metadata. */
export function postEmailFields(post: { title: string; excerpt: string; emailLayout?: unknown }) {
  const layout = post.emailLayout as { root?: { props?: Record<string, unknown> } } | null | undefined;
  const root = layout?.root?.props;
  const subject = typeof root?.subjectOverride === 'string'
    ? root.subjectOverride.replace(/[\r\n]+/g, ' ').trim()
    : '';
  const preheader = typeof root?.preheaderOverride === 'string' ? root.preheaderOverride.trim() : post.excerpt;
  return { emailSubject: subject || post.title, emailPreheader: preheader };
}

/**
 * Editors and above edit any post. Writers edit only drafts they created and
 * that were never published; once live, changes go through an editor.
 */
export function canEditPost(
  actor: Membership,
  post: { createdById: string | null; status: PostStatus },
): boolean {
  if (hasPermission(actor.role, 'posts.publish')) return true;
  return post.createdById === actor.userId && post.status === 'DRAFT';
}

export function writerDraftScope(actor: Membership) {
  return hasPermission(actor.role, 'posts.publish')
    ? {}
    : { createdById: actor.userId, status: 'DRAFT' as const };
}

/** Ids in `next` that weren't in `previous`: only these need to be assignable by the caller. */
export function newlyAdded(
  previous: readonly string[],
  next: readonly string[],
): string[] {
  const before = new Set(previous);
  return next.filter((id) => !before.has(id));
}

/** Whether `actor` may put this author profile on a post (same rule as the authors list). */
export function canAssignAuthor(
  actor: Membership,
  author: { userId: string | null; status: AuthorStatus },
): boolean {
  if (author.status !== 'ACTIVE') return false;
  return (
    hasPermission(actor.role, 'authors.manage') ||
    author.userId === actor.userId
  );
}

/** What still blocks publishing, as field errors. Empty means it can go live. */
export function publishProblems(post: {
  title: string;
  body: { content?: unknown[] };
  authors: { status: AuthorStatus; displayName: string }[];
}): FieldError[] {
  const problems: FieldError[] = [];
  if (!post.title.trim())
    problems.push({ path: 'title', message: 'Add a title' });
  if (!post.body.content?.length)
    problems.push({ path: 'body', message: 'Add some content' });
  if (!post.authors.length)
    problems.push({ path: 'authorIds', message: 'Add at least one author' });
  for (const a of post.authors) {
    if (a.status !== 'ACTIVE') {
      problems.push({
        path: 'authorIds',
        message: `${a.displayName} is archived; remove them or restore the profile`,
      });
    }
  }
  return problems;
}

/** "Ada", "Ada & Bob", "Ada, Bob & Cy": the plain-text byline older cards use. */
export function byline(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}
