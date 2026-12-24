import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { AssetsService } from '../assets/assets.service.js';
import { NewslettersService } from '../email/newsletters.service.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import { nextFreeSlug, slugFrom } from '../common/slugs.js';
import { EMPTY_BODY, hasUnsubscribe, visibleEmailBlocks } from '../documents/post-documents.js';
import type { PuckDocument } from '../documents/puck-document.js';
import { Prisma } from '../generated/prisma/client.js';
import { lockedActor } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  audienceSegmentsQuery,
  campaignAudienceCountQuery,
  validateCampaignSegments,
} from '../segments/campaign-audience.js';
import {
  contended,
  poolExhausted,
  timedOut,
} from '../segments/segment-errors.js';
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
import type {
  AudiencePreviewInput,
  CreatePostInput,
  ListPostsQuery,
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
    },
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

/** The post as the API returns it: draft fields, ordered bylines/categories and publish state. */
function view<T extends SummaryRow>(row: T, assets: AssetsService) {
  const {
    authors: authorRows,
    categories: categoryRows,
    publishedVersion,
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
    'Contributors can’t change a post after it has been published. Ask a Member to change it.',
  );
const cannotDelete = () =>
  apiError(
    403,
    'forbidden',
    'Contributors can only delete their own drafts that were never published',
  );
const PUBLISH_LOCK_TIMEOUT_MS = 20_000;
const publishBusy = () =>
  apiError(
    503,
    'publish_busy',
    'Something else is changing this publication, so your post was not published. Try again shortly.',
  );
const cannotSetEmailAudience = () =>
  apiError(
    403,
    'forbidden',
    'Contributors can’t change the email audience. Ask a Member to change it.',
  );
const setsEmailAudience = (input: {
  emailAudience?: unknown;
  emailIncludeSegments?: unknown;
  emailExcludeSegments?: unknown;
}) =>
  input.emailAudience !== undefined ||
  input.emailIncludeSegments !== undefined ||
  input.emailExcludeSegments !== undefined;

@Injectable()
export class PostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly newsletters: NewslettersService,
    private readonly membership: SegmentMembershipService,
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
      return { count: row?.count ?? 0 };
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
   */
  async publish(actor: Membership, postId: string, version: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', ${String(PUBLISH_LOCK_TIMEOUT_MS)}, true)`;
      // Serialize claims on published slugs within the publication and recheck the role after waiting.
      const current = await lockedActor(tx, actor);
      if (!hasPermission(current.role, 'posts.publish'))
        throw apiError(
          403,
          'forbidden',
          'Your role in this publication does not allow this',
        );
      await tx.$queryRaw`SELECT id FROM posts WHERE id = ${postId}::uuid FOR UPDATE`;
      const post = await this.findFull(tx, actor.publicationId, postId);
      if (post.version !== version) throw this.conflict(post);

      const authors = post.authors.map((a) => a.author);
      const problems = publishProblems({
        title: post.title,
        body: post.body as { content?: unknown[] },
        authors,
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

      const visibility = { publishOnWeb: post.publishOnWeb, audience: post.audience };
      if (visibility.publishOnWeb && visibility.audience === 'EVERYONE') {
        const conflict = await tx.post.findFirst({
          where: {
            id: { not: postId },
            publicationId: actor.publicationId,
            deletedAt: null,
            status: 'PUBLISHED',
            publishedVersion: { is: { slug: post.slug, ...visibility } },
          },
          select: { id: true },
        });
        if (conflict)
          throw apiError(409, 'published_slug_taken', 'A published article already uses this URL', [
            { path: 'slug', message: 'Choose a different article URL' },
          ]);
      }

      const existing = await tx.postVersion.findUnique({
        where: {
          postId_sourceVersion: { postId, sourceVersion: post.version },
        },
        select: { id: true, publishOnWeb: true, audience: true },
      });
      // Publishing an exact legacy revision can establish its missing visibility.
      if (existing && (existing.publishOnWeb === null || existing.audience === null))
        await tx.postVersion.update({ where: { id: existing.id }, data: visibility });
      const snapshot =
        existing ??
        (await tx.postVersion.create({
          data: {
            postId,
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
            authors: authors.map(({ id, displayName, bio, avatarAssetId }) => ({
              id,
              displayName,
              bio,
              avatarAssetId,
            })),
            categories: post.categories.map((c) => c.category),
            publishedById: actor.userId,
          },
          select: { id: true },
        }));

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
      // The first publish emails the post to subscribers when "Send email" is on.
      await this.newsletters.queueForPublish(tx, {
        publicationId: actor.publicationId,
        postId,
        versionId: snapshot.id,
        firstPublish: post.publishedAt === null,
        sendEmail: post.sendEmail,
        audience: post.audience,
        emailAudience: post.emailAudience,
        includeSegments: post.emailIncludeSegments,
        excludeSegments: post.emailExcludeSegments,
        subject: post.emailSubject.trim() || post.title,
        preheader: post.emailPreheader,
        templateId: post.emailTemplateId,
        userId: actor.userId,
      });
      return view(await this.findFull(tx, actor.publicationId, postId), this.assets);
    }, { timeout: 30_000 }).catch((error: unknown) => {
      if (poolExhausted(error) || contended(error) || timedOut(error))
        throw publishBusy();
      throw error;
    });
  }

  /** Takes the post off the website. The draft and published history stay. */
  async unpublish(actor: Membership, postId: string) {
    const post = await this.findFull(this.prisma, actor.publicationId, postId);
    if (post.status !== 'PUBLISHED')
      throw apiError(409, 'not_published', 'This post is not published');
    await this.prisma.post.update({
      where: { id: postId },
      data: { status: 'ARCHIVED', updatedById: actor.userId },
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
    const post = await this.findFull(this.prisma, actor.publicationId, postId);
    if (!canDeletePost(actor, post)) throw cannotDelete();
    const { count } = await this.prisma.post.updateMany({
      where: { id: postId, publicationId: actor.publicationId, deletedAt: null, ...deletablePostScope(actor) },
      data: {
        deletedAt: new Date(),
        status: post.status === 'PUBLISHED' ? 'ARCHIVED' : post.status,
        slug: `${post.slug.slice(0, 80)}-deleted-${postId.slice(-12)}`,
        updatedById: actor.userId,
      },
    });
    if (count !== 1) throw cannotDelete();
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
    current: Prisma.PostGetPayload<{ select: typeof FULL_SELECT }>,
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
      emailIncludeSegments?: string[];
      emailExcludeSegments?: string[];
    },
    previousAuthorIds: string[],
    authorIds: string[] | undefined,
  ) {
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
