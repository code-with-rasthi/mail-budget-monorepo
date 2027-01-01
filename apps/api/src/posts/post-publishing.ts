import { apiError } from '../common/errors.js';
import type { PostAudience, Prisma } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  contended,
  poolExhausted,
  timedOut,
} from '../segments/segment-errors.js';

type Tx = Prisma.TransactionClient;

export function publishLockTransaction<T>(
  prisma: PrismaService,
  action: (tx: Tx) => Promise<T>,
): Promise<T> {
  return prisma
    .$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '20000', true)`;
        return action(tx);
      },
      { timeout: 30_000 },
    )
    .catch((error: unknown) => {
      if (poolExhausted(error) || contended(error) || timedOut(error))
        throw apiError(
          503,
          'publish_busy',
          'Something else is changing this publication. Try again shortly.',
        );
      throw error;
    });
}

export async function lockPostRow(
  tx: Tx,
  publicationId: string,
  postId: string,
) {
  await tx.$queryRaw`SELECT id FROM posts WHERE id = ${postId}::uuid AND publication_id = ${publicationId}::uuid FOR UPDATE`;
}

/** Serialize with other operations that can change a published URL. */
export async function lockPost(tx: Tx, publicationId: string, postId: string) {
  await lockPublication(tx, publicationId);
  await lockPostRow(tx, publicationId, postId);
}

/** Whether another article on the website already has this URL. */
export async function publishedSlugTaken(
  tx: Tx,
  post: {
    id: string;
    publicationId: string;
    slug: string;
    publishOnWeb: boolean | null;
    audience: PostAudience | null;
  },
) {
  if (!post.publishOnWeb || !post.audience) return false;
  const other = await tx.post.findFirst({
    where: {
      id: { not: post.id },
      publicationId: post.publicationId,
      deletedAt: null,
      status: 'PUBLISHED',
      publishedVersion: {
        is: { slug: post.slug, publishOnWeb: true, audience: { not: null } },
      },
    },
    select: { id: true },
  });
  return !!other;
}

/**
 * Publishes the version a send was made from, right before it is emailed. A newer version
 * that went live meanwhile stays. Returns why it can't go out, or null.
 */
export async function publishForSend(
  tx: Tx,
  input: {
    publicationId: string;
    postId: string;
    versionId: string;
    userId: string | null;
  },
): Promise<string | null> {
  const { publicationId, postId, versionId } = input;
  await lockPost(tx, publicationId, postId);
  const [post, version] = await Promise.all([
    tx.post.findUniqueOrThrow({
      where: { id: postId },
      select: {
        status: true,
        publishedAt: true,
        deletedAt: true,
        publishedVersion: { select: { sourceVersion: true } },
      },
    }),
    tx.postVersion.findUniqueOrThrow({
      where: { id: versionId },
      select: {
        sourceVersion: true,
        slug: true,
        publishOnWeb: true,
        audience: true,
      },
    }),
  ]);
  if (post.deletedAt) return 'The post was deleted before it was emailed.';
  const live =
    post.status === 'PUBLISHED' &&
    (post.publishedVersion?.sourceVersion ?? 0) >= version.sourceVersion;
  if (
    !live &&
    (await publishedSlugTaken(tx, { id: postId, publicationId, ...version }))
  )
    return 'Another published article already uses this post’s URL. Change the URL, then send the post again.';
  await tx.post.update({
    where: { id: postId },
    data: {
      scheduledAt: null,
      ...(!live && {
        status: 'PUBLISHED',
        publishedVersionId: versionId,
        publishedAt: post.publishedAt ?? new Date(),
        publishedById: input.userId,
        reviewRequestedAt: null,
      }),
    },
  });
  return null;
}

/** Puts a post that was waiting for its email back to what it was: a draft, or unpublished. */
export async function releasePost(tx: Tx, postId: string) {
  await tx.post.updateMany({
    where: { id: postId, status: 'SCHEDULED', publishedAt: null },
    data: { status: 'DRAFT' },
  });
  await tx.post.updateMany({
    where: { id: postId, status: 'SCHEDULED' },
    data: { status: 'ARCHIVED' },
  });
  await tx.post.updateMany({
    where: { id: postId, scheduledAt: { not: null } },
    data: { scheduledAt: null },
  });
}
