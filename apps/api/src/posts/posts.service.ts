import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { AssetsService } from '../assets/assets.service.js';
import { NewslettersService } from '../email/newsletters.service.js';
import { alreadySent, isWaiting, sendState } from '../email/send-state.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import { nextFreeSlug, slugFrom } from '../common/slugs.js';
import { EMPTY_BODY, hasUnsubscribe, visibleEmailBlocks } from '../documents/post-documents.js';
import type { PuckDocument } from '../documents/puck-document.js';
import { Prisma, type PostAudience } from '../generated/prisma/client.js';
import { lockedActor } from '../members/members.service.js';
import { ReaderCheckoutService } from '../payments/reader-checkout.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import {
  audienceSegmentsQuery,
  campaignAudienceCountQuery,
  requireCampaignSendGuards,
  validateCampaignSegments,
} from '../segments/campaign-audience.js';
import { SegmentMembershipService } from '../segments/segment-membership.service.js';
import {
  byline,
  canAssignAuthor,
  canDeletePost,
  canEditPost,
  deletablePostScope,
  editablePostScope,
  newlyAdded,
  postEmailFields,
  publishProblems,
} from './post-rules.js';
import {
  lockPost,
  lockPostRow,
  publishedSlugTaken,
  publishLockTransaction,
} from './post-publishing.js';
import type {
  AudiencePreviewInput,
  CreatePostInput,
  ListPostsQuery,
  PublishPostInput,
  SendPostInput,
  UpdatePostInput,
} from './posts.schemas.js';

type Tx = Prisma.TransactionClient;

const RELATIONS = {
  authors: {
    orderBy: { position: 'asc' },
    select: {
      author: {
        select: {
          id: true,
          displayName: true,
          bio: true,
          avatarAssetId: true,
          avatar: { select: { storageKey: true, status: true, deletedAt: true } },
          status: true,
        },
      },
    },
  },
  categories: {
    orderBy: { position: 'asc' },
    select: { category: { select: { id: true, name: true, slug: true } } },
  },
  publishedVersion: {
    select: {
      id: true,
      sourceVersion: true,
      createdAt: true,
      publishedById: true,
      publishOnWeb: true,
      audience: true,
    },
  },
  // The one time this post was, or will be, emailed.
  emailSends: {
    where: { status: { not: 'CANCELED' } },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { id: true, status: true, lockedUntil: true, fromAddress: true },
  },
} satisfies Prisma.PostSelect;

const SUMMARY_SELECT = {
  id: true,
  version: true,
  status: true,
  title: true,
  slug: true,
  excerpt: true,
  coverAssetId: true,
  coverUrl: true,
  emailSubject: true,
  emailPreheader: true,
  emailTemplateId: true,
  emailTemplateVersionId: true,
  featured: true,
  readingMinutes: true,
  seoTitle: true,
  seoDescription: true,
  sendEmail: true,
  publishOnWeb: true,
  audience: true,
  emailAudience: true,
  emailIncludeSegments: true,
  emailExcludeSegments: true,
  reviewRequestedAt: true,
  scheduledAt: true,
  publishedAt: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
  ...RELATIONS,
} satisfies Prisma.PostSelect;

const FULL_SELECT = {
  ...SUMMARY_SELECT,
  body: true,
  bodySchemaVersion: true,
  emailLayout: true,
} satisfies Prisma.PostSelect;

type SummaryRow = Prisma.PostGetPayload<{ select: typeof SUMMARY_SELECT }>;
type FullRow = Prisma.PostGetPayload<{ select: typeof FULL_SELECT }>;

/** The post as the API returns it: draft fields, ordered bylines/categories and publish state. */
function view<T extends SummaryRow>(row: T, assets: AssetsService) {
  const {
    authors: authorRows,
    categories: categoryRows,
    publishedVersion,
    emailSends: [send],
    scheduledAt,
    ...rest
  } = row;
  const authors = authorRows.map(({ author: { avatar, ...author } }) => ({
    ...author,
    avatarUrl: avatar?.status === 'READY' && !avatar.deletedAt ? assets.urlFor(avatar.storageKey) : null,
  }));
  const categories = categoryRows.map((c) => c.category);
  return {
    ...rest,
    ...('emailLayout' in row ? postEmailFields({ ...row, emailLayout: row.emailLayout }) : {
      emailSubject: row.emailSubject || row.title,
      emailPreheader: row.emailSubject || row.emailPreheader ? row.emailPreheader : row.excerpt,
    }),
    authorIds: authors.map((a) => a.id),
    authors,
    byline: byline(authors.map((a) => a.displayName)),
    categoryIds: categories.map((c) => c.id),
    categories,
    published: publishedVersion
      ? {
          versionId: publishedVersion.id,
          sourceVersion: publishedVersion.sourceVersion,
          lastPublishedAt: publishedVersion.createdAt,
          publishedById: publishedVersion.publishedById,
          onWeb: publishedVersion.publishOnWeb !== false,
          audience: publishedVersion.audience,
        }
      : null,
    // Null while the post was never emailed. How the email went is in /email-sends.
    email: send
      ? {
          sendId: send.id,
          state: sendState(send, !!scheduledAt),
          scheduledAt: isWaiting(send) ? scheduledAt : null,
        }
      : null,
    // True when the live version is older than the draft.
    hasUnpublishedChanges:
      row.status === 'PUBLISHED' &&
      publishedVersion?.sourceVersion !== row.version,
  };
}

const notFound = () => apiError(404, 'post_not_found', 'Post not found');
const isUnique = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
const slugTaken = () => {
  const message = 'Another post already uses this URL';
  return apiError(409, 'slug_taken', message, [{ path: 'slug', message }]);
};
const cannotEdit = () =>
  apiError(
    403,
    'forbidden',
    'Contributors can’t change a post after it has been scheduled or published. Ask a Member to change it.',
  );
const cannotDelete = () =>
  apiError(
    403,
    'forbidden',
    'Contributors can only delete their own drafts that were never published',
  );
const cannotSetEmailAudience = () =>
  apiError(
    403,
    'forbidden',
    'Contributors can’t change the email audience. Ask a Member to change it.',
  );
const cannotSetAccess = () =>
  apiError(
    403,
    'forbidden',
    'Contributors can’t change who can read a post. Ask a Member to change it.',
  );
const setsEmailAudience = (input: {
  emailAudience?: unknown;
  emailIncludeSegments?: unknown;
  emailExcludeSegments?: unknown;
}) =>
  input.emailAudience !== undefined ||
  input.emailIncludeSegments !== undefined ||
  input.emailExcludeSegments !== undefined;

const emailPending = (action: string) =>
  apiError(
    409,
    'email_pending',
    `This post’s email hasn’t gone out yet. Stop it in the Send window first, then ${action}.`,
  );

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly newsletters: NewslettersService,
    private readonly membership: SegmentMembershipService,
    private readonly publinnPlans: PublinnPlansService,
    private readonly readerPlans: ReaderCheckoutService,
  ) {}

  audienceSegments(publicationId: string) {
    return this.membership.read(publicationId, (tx) =>
      tx.$queryRaw<{ id: string; name: string; members: number }[]>(
        audienceSegmentsQuery(publicationId),
      ),
    );
  }

  previewAudience(publicationId: string, input: AudiencePreviewInput) {
    return this.membership.read(publicationId, async (tx) => {
      await validateCampaignSegments(
        tx,
        publicationId,
        input.emailIncludeSegments,
        input.emailExcludeSegments,
      );
      const [row] = await tx.$queryRaw<{ count: number }[]>(
        campaignAudienceCountQuery(
          publicationId,
          input.audience,
          input.emailIncludeSegments,
          input.emailExcludeSegments,
        ),
      );
      const paused = await this.publinnPlans.emailsPaused(publicationId, tx);
      return { count: row?.count ?? 0, ...(paused && { paused }) };
    });
  }

  async list(actor: Membership, query: ListPostsQuery) {
    const after = query.cursor
      ? decodeCursor(query.cursor, ['updatedAt', 'id'] as const)
      : null;
    const where: Prisma.PostWhereInput = {
      publicationId: actor.publicationId,
      deletedAt: null,
      ...(query.status && { status: query.status }),
      ...(query.categoryId && {
        categories: { some: { categoryId: query.categoryId } },
      }),
      ...(query.authorId && {
        authors: { some: { authorProfileId: query.authorId } },
      }),
      ...(query.q && { title: { contains: query.q, mode: 'insensitive' } }),
      ...(query.inReview !== undefined && {
        reviewRequestedAt: query.inReview ? { not: null } : null,
      }),
      ...(query.mine && { createdById: actor.userId }),
      ...(after && {
        OR: [
          { updatedAt: { lt: new Date(after.updatedAt) } },
          { updatedAt: new Date(after.updatedAt), id: { lt: after.id } },
        ],
      }),
    };
    const rows = await this.prisma.post.findMany({
      where,
      select: SUMMARY_SELECT,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      (r) => ({ updatedAt: r.updatedAt.toISOString(), id: r.id }),
      (row) => view(row, this.assets),
    );
  }

  async get(actor: Membership, postId: string) {
    return view(
      await this.findFull(this.prisma, actor.publicationId, postId),
      this.assets,
    );
  }

  /**
   * Starts a draft. Without authorIds, the caller's own author profile is the
   * byline. Without a slug, one is made from the title. With emailTemplateId,
   * the template's saved body and email layout are copied in (unless given):
   * the post owns its copy, so later template saves don't change it.
   */
  async create(actor: Membership, input: CreatePostInput) {
    if (setsEmailAudience(input) && !hasPermission(actor.role, 'posts.publish'))
      throw cannotSetEmailAudience();
    await this.checkAccess(actor, input.audience);
    const selectedDefault =
      input.emailTemplateId === undefined && input.emailLayout === undefined &&
      input.body === undefined && input.sendEmail !== false
        ? await this.prisma.emailSettings.findUnique({
            where: { publicationId: actor.publicationId },
            select: { defaultTemplateId: true },
          })
        : null;
    const values = selectedDefault?.defaultTemplateId
      ? { ...input, emailTemplateId: selectedDefault.defaultTemplateId }
      : input;
    const authorIds = input.authorIds ?? (await this.defaultAuthorIds(actor));
    await this.checkReferences(actor, values, [], authorIds);
    const { authorIds: _a, categoryIds = [], ...fields } = values;
    const title = fields.title ?? '';
    const slug =
      fields.slug ?? (await this.freeSlug(actor.publicationId, title));
    const template = fields.emailTemplateId
      ? await this.templateCopy(fields.emailTemplateId)
      : null;
    const emailLayout = fields.emailLayout !== undefined ? fields.emailLayout : template?.email;
    const emailBody = emailLayout?.content?.find((block) => block.type === 'EmailArticleBody');
    const layoutWithHeader = emailLayout && emailBody && emailLayout.root.props.layoutVersion !== 2 && emailLayout.root.props.articleHeader === undefined
      ? {
          ...emailLayout,
          root: {
            props: {
              ...emailLayout.root.props,
              articleHeader: { subtitle: emailBody.props.showTitle !== false, date: true, readingTime: false },
              articleHeaderImage: emailLayout.root.props.articleHeaderImage ?? { src: '', alt: '' },
            },
          },
        }
      : emailLayout;

    try {
      const post = await this.prisma.post.create({
        data: {
          ...fields,
          ...postEmailFields({ title, excerpt: fields.excerpt ?? '', emailLayout: layoutWithHeader }),
          title,
          slug,
          body: (fields.body ??
            template?.body ??
            EMPTY_BODY) as unknown as Prisma.InputJsonValue,
          emailLayout: jsonOrNull(layoutWithHeader),
          emailTemplateVersionId: template?.versionId,
          publicationId: actor.publicationId,
          createdById: actor.userId,
          updatedById: actor.userId,
          authors: {
            create: authorIds.map((authorProfileId, position) => ({
              authorProfileId,
              position,
            })),
          },
          categories: {
            create: categoryIds.map((categoryId, position) => ({
              categoryId,
              position,
            })),
          },
        },
        select: FULL_SELECT,
      });
      return view(post, this.assets);
    } catch (err) {
      throw isUnique(err) ? slugTaken() : err;
    }
  }

  /**
   * Saves the draft. `version` must be the version the editor loaded; if
   * someone saved since, nothing is written and the 409 carries the latest
   * post so the editor can offer to merge or reload without losing work.
   */
  async update(actor: Membership, postId: string, input: UpdatePostInput) {
    if (setsEmailAudience(input) && !hasPermission(actor.role, 'posts.publish'))
      throw cannotSetEmailAudience();
    const { version, authorIds, categoryIds, body, emailLayout, ...fields } =
      input;
    const current = await this.findFull(
      this.prisma,
      actor.publicationId,
      postId,
    );
    if (!canEditPost(actor, current)) throw cannotEdit();
    if (current.version !== version) throw this.conflict(current);
    if (
      input.sendEmail === false &&
      (await this.newsletters.isPending(this.prisma, postId))
    )
      throw emailPending('turn Email off');
    if (input.audience !== undefined && input.audience !== current.audience)
      await this.checkAccess(actor, input.audience);
    await this.checkReferences(
      actor,
      input,
      current.authors.map((a) => a.author.id),
      authorIds,
    );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const data: Prisma.PostUncheckedUpdateManyInput = {
          ...fields,
          ...postEmailFields({
            title: fields.title ?? current.title,
            excerpt: fields.excerpt ?? current.excerpt,
            emailLayout: emailLayout === undefined ? current.emailLayout : emailLayout,
          }),
          ...(body !== undefined && {
            body: body as unknown as Prisma.InputJsonValue,
          }),
          ...(emailLayout !== undefined && {
            emailLayout: jsonOrNull(emailLayout),
          }),
          // A different template's id no longer describes where the layout came from.
          ...(fields.emailTemplateId !== undefined &&
            fields.emailTemplateId !== current.emailTemplateId && {
              emailTemplateVersionId: null,
            }),
          version: { increment: 1 },
          updatedById: actor.userId,
        };
        // Only writes if nobody saved since `version` (optimistic lock).
        const { count } = await tx.post.updateMany({
          where: {
            id: postId,
            publicationId: actor.publicationId,
            version,
            deletedAt: null,
            ...editablePostScope(actor),
          },
          data,
        });
        if (count !== 1) {
          const latest = await this.findFull(tx, actor.publicationId, postId);
          if (!canEditPost(actor, latest)) throw cannotEdit();
          throw this.conflict(latest);
        }

        if (authorIds) {
          await tx.postAuthor.deleteMany({ where: { postId } });
          await tx.postAuthor.createMany({
            data: authorIds.map((authorProfileId, position) => ({
              postId,
              authorProfileId,
              position,
            })),
          });
        }
        if (categoryIds) {
          await tx.postCategory.deleteMany({ where: { postId } });
          await tx.postCategory.createMany({
            data: categoryIds.map((categoryId, position) => ({
              postId,
              categoryId,
              position,
            })),
          });
        }
        return view(await this.findFull(tx, actor.publicationId, postId), this.assets);
      });
    } catch (err) {
      throw isUnique(err) ? slugTaken() : err;
    }
  }

  /**
   * Makes `version` of the draft live: copies it into an immutable
   * PostVersion (with author and category names as they are now) and points
   * the post at it. Publishing a version that was published before reuses it.
   * This never emails the post; `send` does.
   */
  async publish(actor: Membership, postId: string, input: PublishPostInput) {
    await this.checkPaidPlan(await this.findFull(this.prisma, actor.publicationId, postId), actor);
    return this.publishTransaction(actor, postId, async (tx) => {
      const post = await this.findFull(tx, actor.publicationId, postId);
      if (post.version !== input.version) throw this.conflict(post);
      this.checkPublishable(post);
      if (!post.publishedAt && !post.publishOnWeb)
        throw apiError(
          409,
          'email_only',
          'This post only goes out by email. Use Send to email it.',
        );
      // An editor opened before Send existed still promises that publishing emails the post.
      if (
        input.email === undefined &&
        !post.publishedAt &&
        post.sendEmail &&
        !post.emailSends.length
      )
        throw apiError(
          409,
          'use_send',
          'Posts are now emailed with the Send button. Reload this page, then choose Send to email the post, or Publish to only put it on your website.',
        );
      await this.checkPublishedSlug(tx, actor, post);
      const snapshot = await this.snapshot(tx, actor, post);
      await tx.post.update({
        where: { id: postId },
        data: {
          status: 'PUBLISHED',
          publishedVersionId: snapshot.id,
          publishedAt: post.publishedAt ?? new Date(),
          publishedById: actor.userId,
          reviewRequestedAt: null,
          ...postEmailFields(post),
        },
      });
      return view(await this.findFull(tx, actor.publicationId, postId), this.assets);
    });
  }

  /**
   * Emails `version` of the post, now (after a short undo time) or at a chosen time. The
   * post is copied when this is called: later edits stay in the draft. The newsletter
   * worker publishes that copy on the post's channels right before the email goes out.
   */
  async send(actor: Membership, postId: string, input: SendPostInput) {
    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
    this.newsletters.requireSending();
    const check = (post: FullRow) => {
      this.newsletters.checkNotSent(post.emailSends[0]);
      if (post.version !== input.version) throw this.conflict(post);
      if (!post.sendEmail)
        throw apiError(
          409,
          'email_off',
          'Turn on Email under “Where this post goes” first.',
        );
      this.checkPublishable(post);
    };
    const draft = await this.findFull(this.prisma, actor.publicationId, postId);
    check(draft);
    await this.checkPaidPlan(draft, actor);
    // A design that can't be built is reported now, not when the email is due.
    await this.newsletters.checkRender(actor.publicationId, postId);

    const sendId = await this.publishTransaction(actor, postId, async (tx) => {
      const post = await this.findFull(tx, actor.publicationId, postId);
      check(post);
      if (post.emailAudience !== null && post.emailAudience !== input.audience)
        throw apiError(
          409,
          'audience_mismatch',
          'Choose the same audience in the Send window or change the audience saved on the post.',
        );
      await this.checkPublishedSlug(tx, actor, post);
      const snapshot = await this.snapshot(tx, actor, post);
      const { emailSubject, emailPreheader } = postEmailFields(post);
      const id = await this.newsletters.queue(tx, {
        publicationId: actor.publicationId,
        postId,
        versionId: snapshot.id,
        templateId: post.emailTemplateId,
        templateVersionId: post.emailTemplateVersionId,
        subject: emailSubject,
        preheader: emailPreheader,
        audience: input.audience,
        includeSegments: post.emailIncludeSegments,
        excludeSegments: post.emailExcludeSegments,
        scheduledAt,
        timeZone: input.timeZone ?? null,
        userId: actor.userId,
      });
      await tx.post.update({
        where: { id: postId },
        data: {
          scheduledAt,
          ...(post.status !== 'PUBLISHED' && { status: 'SCHEDULED' }),
        },
      });
      return id;
    }).catch((err: unknown) => {
      // The database's own guard against a second send.
      throw isUnique(err) ? alreadySent() : err;
    });
    return this.newsletters.get(actor.publicationId, sendId);
  }

  private publishTransaction<T>(
    actor: Membership,
    postId: string,
    action: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return publishLockTransaction(this.prisma, async (tx) => {
      const current = await lockedActor(tx, actor);
      if (!hasPermission(current.role, 'posts.publish'))
        throw apiError(
          403,
          'forbidden',
          'Your role in this publication does not allow this',
        );
      await lockPostRow(tx, actor.publicationId, postId);
      return action(tx);
    });
  }

  /** Takes the post off the website. The draft and published history stay. */
  async unpublish(actor: Membership, postId: string) {
    await publishLockTransaction(this.prisma, async (tx) => {
      await lockPost(tx, actor.publicationId, postId);
      const post = await this.findFull(tx, actor.publicationId, postId);
      if (post.status !== 'PUBLISHED')
        throw apiError(409, 'not_published', 'This post is not published');
      // Its email would put it back on the website.
      if (await this.newsletters.isPending(tx, postId))
        throw emailPending('unpublish the post');
      await tx.post.update({
        where: { id: postId },
        data: { status: 'ARCHIVED', updatedById: actor.userId },
      });
    });
    return this.get(actor, postId);
  }

  /** A contributor asks a member to publish. Cleared when the post is published. */
  async requestReview(actor: Membership, postId: string) {
    const post = await this.findFull(this.prisma, actor.publicationId, postId);
    if (!canEditPost(actor, post)) throw cannotEdit();
    const { count } = await this.prisma.post.updateMany({
      where: { id: postId, publicationId: actor.publicationId, deletedAt: null, ...editablePostScope(actor) },
      data: { reviewRequestedAt: new Date() },
    });
    if (count !== 1) throw cannotEdit();
    return this.get(actor, postId);
  }

  /** Soft delete. The slug is freed so a new post can use it. */
  async remove(actor: Membership, postId: string) {
    await publishLockTransaction(this.prisma, async (tx) => {
      await lockPost(tx, actor.publicationId, postId);
      const post = await this.findFull(tx, actor.publicationId, postId);
      if (!canDeletePost(actor, post)) throw cannotDelete();
      if (await this.newsletters.isPending(tx, postId))
        throw emailPending('delete the post');
      const { count } = await tx.post.updateMany({
        where: { id: postId, publicationId: actor.publicationId, deletedAt: null, ...deletablePostScope(actor) },
        data: {
          deletedAt: new Date(),
          status: post.status === 'PUBLISHED' ? 'ARCHIVED' : post.status,
          slug: `${post.slug.slice(0, 80)}-deleted-${postId.slice(-12)}`,
          updatedById: actor.userId,
        },
      });
      if (count !== 1) throw cannotDelete();
    });
  }

  /** Choosing who can read a post is a publishing decision, like choosing who gets the email. */
  private async checkAccess(actor: Membership, audience: PostAudience | undefined) {
    if (audience === undefined) return;
    if (!hasPermission(actor.role, 'posts.publish')) throw cannotSetAccess();
    if (audience === 'PAID') await this.requirePaidPlan(actor.publicationId);
  }

  /**
   * A post can only become paid while readers can buy a plan. One that is paid already can
   * still be corrected: when the last plan goes away, paid posts stay locked.
   */
  private async checkPaidPlan(post: FullRow, { publicationId }: Membership) {
    const already = post.status === 'PUBLISHED' && post.publishedVersion?.audience === 'PAID';
    if (post.audience === 'PAID' && !already) await this.requirePaidPlan(publicationId);
  }

  async accessChoices(publicationId: string) {
    return { paidPlanForSale: await this.readerPlans.hasPlanForSale(publicationId) };
  }

  private async requirePaidPlan(publicationId: string) {
    if (await this.readerPlans.hasPlanForSale(publicationId)) return;
    const message = 'Put a paid plan on sale before you make a post paid.';
    throw apiError(409, 'paid_plan_required', message, [{ path: 'audience', message }]);
  }

  /** What still blocks the post from reaching readers, as one error. */
  private checkPublishable(post: FullRow) {
    const problems = publishProblems({
      title: post.title,
      body: post.body as { content?: unknown[] },
      authors: post.authors.map((a) => a.author),
    });
    const email = post.emailLayout as unknown as PuckDocument | null;
    if (post.sendEmail && email?.root.props.layoutVersion === 2) {
      if (email.content.filter((item) => item.type === 'EmailArticleBody').length !== 1)
        problems.push({ path: 'emailLayout', message: 'Include Article Content exactly once' });
      if (!hasUnsubscribe(visibleEmailBlocks(email)))
        problems.push({ path: 'emailLayout', message: 'Add an Unsubscribe widget to the email layout' });
    }
    if (problems.length)
      throw apiError(400, 'cannot_publish', problems[0].message, problems);
  }

  private async checkPublishedSlug(tx: Tx, { publicationId }: Membership, post: FullRow) {
    if (await publishedSlugTaken(tx, { ...post, publicationId }))
      throw apiError(409, 'published_slug_taken', 'A published article already uses this URL', [
        { path: 'slug', message: 'Choose a different article URL' },
      ]);
  }

  /** The immutable copy of the draft's current version. */
  private async snapshot(tx: Tx, actor: Membership, post: FullRow) {
    const visibility = { publishOnWeb: post.publishOnWeb, audience: post.audience };
    const existing = await tx.postVersion.findUnique({
      where: {
        postId_sourceVersion: { postId: post.id, sourceVersion: post.version },
      },
      select: { id: true, publishOnWeb: true, audience: true },
    });
    // Publishing an exact legacy revision can establish its missing visibility.
    if (existing && (existing.publishOnWeb === null || existing.audience === null))
      await tx.postVersion.update({ where: { id: existing.id }, data: visibility });
    return (
      existing ??
      tx.postVersion.create({
        data: {
          postId: post.id,
          sourceVersion: post.version,
          ...visibility,
          title: post.title,
          slug: post.slug,
          excerpt: post.excerpt,
          coverAssetId: post.coverAssetId,
          coverUrl: post.coverUrl,
          body: post.body as Prisma.InputJsonValue,
          bodySchemaVersion: post.bodySchemaVersion,
          ...postEmailFields(post),
          emailLayout: jsonOrNull(post.emailLayout),
          featured: post.featured,
          readingMinutes: post.readingMinutes,
          seoTitle: post.seoTitle,
          seoDescription: post.seoDescription,
          authors: post.authors.map(({ author: { id, displayName, bio, avatarAssetId } }) => ({
            id,
            displayName,
            bio,
            avatarAssetId,
          })),
          categories: post.categories.map((c) => c.category),
          publishedById: actor.userId,
        },
        select: { id: true },
      })
    );
  }

  private async findFull(
    db: Tx | PrismaService,
    publicationId: string,
    postId: string,
  ) {
    const post = await db.post.findFirst({
      where: { id: postId, publicationId, deletedAt: null },
      select: FULL_SELECT,
    });
    if (!post) throw notFound();
    return post;
  }

  private conflict(
    current: FullRow,
  ) {
    return apiError(
      409,
      'version_conflict',
      'Someone else saved this post since you opened it. Your changes were not saved.',
      undefined,
      { currentVersion: current.version, current: view(current, this.assets) },
    );
  }

  /** Asset, template, category and author ids must belong to this publication. */
  private async checkReferences(
    { publicationId }: Membership,
    input: {
      coverAssetId?: string | null;
      emailTemplateId?: string | null;
      categoryIds?: string[];
      emailAudience?: CreatePostInput['emailAudience'];
      emailIncludeSegments?: string[];
      emailExcludeSegments?: string[];
    },
    previousAuthorIds: string[],
    authorIds: string[] | undefined,
  ) {
    await requireCampaignSendGuards(this.prisma, input);
    await validateCampaignSegments(
      this.prisma,
      publicationId,
      input.emailIncludeSegments,
      input.emailExcludeSegments,
    );
    if (input.coverAssetId)
      await this.assets.assertUsable(
        publicationId,
        input.coverAssetId,
        'coverAssetId',
      );

    if (input.emailTemplateId) {
      const template = await this.prisma.template.findFirst({
        where: {
          id: input.emailTemplateId,
          kind: 'EMAIL',
          isArchived: false,
          OR: [{ publicationId }, { publicationId: null }],
        },
        select: { id: true },
      });
      if (!template) {
        const message =
          'Choose an email template from this publication or the defaults';
        throw apiError(400, 'invalid_template', message, [
          { path: 'emailTemplateId', message },
        ]);
      }
    }

    if (input.categoryIds?.length) {
      const found = await this.prisma.category.count({
        where: { id: { in: input.categoryIds }, publicationId },
      });
      if (found !== input.categoryIds.length) {
        const message = 'Choose categories from this publication';
        throw apiError(400, 'invalid_category', message, [
          { path: 'categoryIds', message },
        ]);
      }
    }

    if (authorIds?.length) {
      const profiles = await this.prisma.authorProfile.findMany({
        where: { id: { in: authorIds }, publicationId },
        select: { id: true, userId: true, status: true, displayName: true },
      });
      if (profiles.length !== authorIds.length) {
        const message = 'Choose authors from this publication';
        throw apiError(400, 'invalid_author', message, [
          { path: 'authorIds', message },
        ]);
      }
      // Authors already on the post may stay; only additions must be active.
      const added = new Set(newlyAdded(previousAuthorIds, authorIds));
      const blocked = profiles.filter(
        (p) => added.has(p.id) && !canAssignAuthor(p),
      );
      if (blocked.length) {
        const message = `You can't add ${blocked.map((p) => p.displayName).join(', ')} as an author`;
        throw apiError(403, 'author_not_assignable', message, [
          { path: 'authorIds', message },
        ]);
      }
    }
  }

  /** The saved design of a template checkReferences already accepted. */
  private async templateCopy(templateId: string) {
    const t = await this.prisma.template.findUniqueOrThrow({
      where: { id: templateId },
      select: { content: true, version: true },
    });
    const version = await this.prisma.templateVersion.findUnique({
      where: { templateId_version: { templateId, version: t.version } },
      select: { id: true },
    });
    const { body, email } = t.content as { body: unknown; email: unknown };
    return {
      body,
      email: email as PuckDocument | undefined,
      versionId: version?.id ?? null,
    };
  }

  private async defaultAuthorIds(actor: Membership): Promise<string[]> {
    const own = await this.prisma.authorProfile.findFirst({
      where: {
        publicationId: actor.publicationId,
        userId: actor.userId,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    return own ? [own.id] : [];
  }

  private async freeSlug(publicationId: string, title: string) {
    const base = slugFrom(title, 80, 'untitled');
    const taken = await this.prisma.post.findMany({
      where: { publicationId, slug: { startsWith: base } },
      select: { slug: true },
    });
    return nextFreeSlug(base, new Set(taken.map((p) => p.slug)));
  }
}

/** Prisma needs DbNull (not JS null) to clear a nullable JSON column. */
function jsonOrNull(value: unknown) {
  if (value === undefined) return undefined;
  return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}
