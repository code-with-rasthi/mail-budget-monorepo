import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import type { FieldError } from '../common/errors.js';
import type { AuthorStatus, PostStatus } from '../generated/prisma/client.js';

interface PostState {
  createdById: string | null;
  status: PostStatus;
  publishedAt: Date | null;
}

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
 * Members and above edit any post. Contributors edit anyone's draft until it
 * is first published. After that an edit could reach readers without a review:
 * an email still being sent reads the post's current template.
 */
export function canEditPost(
  actor: Membership,
  post: Pick<PostState, 'status' | 'publishedAt'>,
): boolean {
  if (hasPermission(actor.role, 'posts.publish')) return true;
  return post.status === 'DRAFT' && post.publishedAt === null;
}

/** canEditPost as a query filter, so a post published meanwhile isn't written. */
export function editablePostScope(actor: Membership) {
  return hasPermission(actor.role, 'posts.publish')
    ? {}
    : { status: 'DRAFT' as const, publishedAt: null };
}

/** Contributors delete only drafts they created that were never published. */
export function canDeletePost(actor: Membership, post: PostState): boolean {
  if (hasPermission(actor.role, 'posts.delete')) return true;
  return (
    post.createdById === actor.userId &&
    post.status === 'DRAFT' &&
    post.publishedAt === null
  );
}

/** canDeletePost as a query filter. */
export function deletablePostScope(actor: Membership) {
  return hasPermission(actor.role, 'posts.delete')
    ? {}
    : {
        createdById: actor.userId,
        status: 'DRAFT' as const,
        publishedAt: null,
      };
}

/** Ids in `next` that weren't in `previous`: only these need to be assignable by the caller. */
export function newlyAdded(
  previous: readonly string[],
  next: readonly string[],
): string[] {
  const before = new Set(previous);
  return next.filter((id) => !before.has(id));
}

/** Anyone who writes posts may credit any active author of the publication. */
export function canAssignAuthor(author: { status: AuthorStatus }): boolean {
  return author.status === 'ACTIVE';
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
