import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { PostAudience, SubscriberTier } from '../generated/prisma/client.js';
import { postOpening } from '../posts/post-opening.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ONBOARDING_FORM } from '../subscribers/onboarding-fields.js';
import { normalizeHost, parseSiteHost } from './host.js';
import { rebindPageIds, templatePageIds } from './page-links.js';

// A web post as readers see it: only what its published version holds.
const POST_SUMMARY = {
  id: true,
  publishedAt: true,
  publishedVersion: {
    select: {
      title: true,
      slug: true,
      excerpt: true,
      coverUrl: true,
      coverAssetId: true,
      featured: true,
      audience: true,
      readingMinutes: true,
      authors: true,
      categories: true,
      seoTitle: true,
      seoDescription: true,
    },
  },
} as const;

type PostRow = {
  id: string;
  publishedAt: Date | null;
  publishedVersion: {
    title: string;
    slug: string;
    excerpt: string;
    coverUrl: string | null;
    coverAssetId: string | null;
    featured: boolean;
    audience: PostAudience | null;
    readingMinutes: number | null;
    authors: unknown;
    categories: unknown;
    seoTitle: string | null;
    seoDescription: string | null;
    body?: unknown;
  } | null;
};

type Byline = { id: string; displayName: string; bio?: string | null };
type CategoryRef = { id: string; name: string; slug: string };

const list = <T>(value: unknown): T[] =>
  Array.isArray(value) ? (value as T[]) : [];

/** Who may read a whole post. `tier` is a signed-in reader's; strangers have none. */
const opens = (audience: PostAudience | null, tier?: SubscriberTier) =>
  audience === 'EVERYONE' || (audience === 'FREE' && !!tier) || (audience === 'PAID' && tier === 'PAID');

function toPublicPost(row: PostRow, covers: Map<string, string>, tier?: SubscriberTier) {
  const v = row.publishedVersion!;
  const locked = !opens(v.audience, tier);
  return {
    id: row.id,
    slug: v.slug,
    title: v.title,
    excerpt: v.excerpt,
    // An uploaded cover wins over a pasted image URL.
    coverUrl: (v.coverAssetId && covers.get(v.coverAssetId)) || v.coverUrl,
    publishedAt: row.publishedAt,
    featured: v.featured,
    audience: v.audience,
    readingMinutes: v.readingMinutes,
    seoTitle: v.seoTitle,
    seoDescription: v.seoDescription,
    // Public bylines only: no user ids or emails leave this endpoint.
    authors: list<Byline>(v.authors).map((a) => ({
      id: a.id,
      displayName: a.displayName,
      bio: a.bio ?? '',
    })),
    categories: list<CategoryRef>(v.categories).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
    })),
    // The only place a body leaves this service: a locked post gives its opening and no more.
    ...(v.body !== undefined
      ? { locked, body: locked ? postOpening(v.body) : v.body }
      : {}),
  };
}

/**
 * Serves published websites to readers. The request's host decides the
 * publication: <slug>.<SITE_DOMAIN>, or a verified custom website domain.
 * Only published data is returned: never drafts, members or settings.
 */
@Injectable()
export class PublicSitesService {
  private readonly roots: string[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    config: ConfigService<Env, true>,
  ) {
    const root = config.get('SITE_DOMAIN', { infer: true });
    const production = config.get('NODE_ENV', { infer: true }) === 'production';
    this.roots = production ? [root] : [root, 'localhost'];
  }

  /** The publication a host serves, or a 404 that doesn't say why. */
  private async resolve(rawHost: string) {
    const host = parseSiteHost(rawHost, this.roots);
    const notFound = () =>
      apiError(404, 'site_not_found', 'No site is published at this address');
    if (!host) throw notFound();

    const publication =
      host.kind === 'subdomain'
        ? await this.prisma.publication.findFirst({
            where: { slug: host.slug, deletedAt: null },
            select: { id: true, name: true, slug: true, description: true },
          })
        : await this.prisma.domain
            .findFirst({
              where: {
                hostname: host.hostname,
                purpose: 'WEBSITE',
                status: 'VERIFIED',
              },
              select: {
                publication: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    description: true,
                    deletedAt: true,
                  },
                },
              },
            })
            .then((d) =>
              d && !d.publication.deletedAt
                ? {
                    id: d.publication.id,
                    name: d.publication.name,
                    slug: d.publication.slug,
                    description: d.publication.description,
                  }
                : null,
            );
    if (!publication) throw notFound();

    // Once a writer's own domain is verified, the free subdomain sends readers there.
    let redirectTo: string | null = null;
    if (host.kind === 'subdomain') {
      const own = await this.prisma.domain.findFirst({
        where: {
          publicationId: publication.id,
          purpose: 'WEBSITE',
          status: 'VERIFIED',
        },
        orderBy: { verifiedAt: 'asc' },
        select: { hostname: true },
      });
      redirectTo = own?.hostname ?? null;
    }
    return { publication, host: normalizeHost(rawHost)!, redirectTo };
  }

  /**
   * Published posts readers may see. Visibility comes from the published
   * snapshot, so an unpublished edit to the draft changes nothing here.
   */
  livePosts(publicationId: string, slug?: string | { in: string[] }) {
    return {
      publicationId,
      deletedAt: null,
      status: 'PUBLISHED' as const,
      publishedVersion: {
        is: {
          publishOnWeb: true,
          // Null: published before this was saved with a post, so nobody knows who it was for.
          audience: { not: null },
          ...(slug ? { slug } : {}),
        },
      },
    };
  }

  /** Delivery URLs for the posts' uploaded covers, by asset id. */
  private async covers(publicationId: string, rows: PostRow[]) {
    const ids = [
      ...new Set(rows.flatMap((r) => r.publishedVersion?.coverAssetId ?? [])),
    ];
    if (!ids.length) return new Map<string, string>();
    const assets = await this.prisma.asset.findMany({
      where: {
        publicationId,
        id: { in: ids },
        status: 'READY',
        deletedAt: null,
      },
      select: { id: true, storageKey: true },
    });
    return new Map(
      assets.flatMap(({ id, storageKey }) => {
        const url = this.assets.urlFor(storageKey);
        return url ? [[id, url] as const] : [];
      }),
    );
  }

  /** The published website and its web posts, newest first. */
  async site(rawHost: string) {
    const { publication, host, redirectTo } = await this.resolve(rawHost);
    const website = await this.prisma.website.findUnique({
      where: { publicationId: publication.id },
      select: {
        publishedAt: true,
        subscriberOnboardingEnabled: true,
        subscriberOnboardingPageId: true,
        // Its pages' keys are what menu links copied from the template point at.
        templateVersion: { select: { content: true } },
        publishedVersion: {
          select: { number: true, snapshot: true, createdAt: true },
        },
      },
    });
    if (!website?.publishedVersion)
      throw apiError(
        404,
        'site_not_published',
        'This site has not been published yet',
        undefined,
        {
          publication: { name: publication.name },
        },
      );

    const posts = await this.prisma.post.findMany({
      where: this.livePosts(publication.id),
      select: POST_SUMMARY,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    const covers = await this.covers(publication.id, posts);
    const snapshot = website.publishedVersion.snapshot as {
      pages?: { id: string; path: string }[];
    } & Record<string, unknown>;
    const ids = templatePageIds(
      website.templateVersion?.content,
      snapshot.pages ?? [],
    );
    const onboardingPage = website.subscriberOnboardingEnabled
      ? snapshot.pages?.find(({ id }) => id === website.subscriberOnboardingPageId)
      : undefined;
    return {
      publication,
      host,
      redirectTo,
      website: {
        version: website.publishedVersion.number,
        updatedAt: website.publishedVersion.createdAt,
        // Menu links to template pages now name this site's pages.
        ...rebindPageIds(snapshot, ids),
        onboarding: onboardingPage
          ? { pageId: onboardingPage.id, formBlockId: ONBOARDING_FORM.blockId }
          : null,
      },
      posts: posts.map((post) => toPublicPost(post, covers)),
    };
  }

  /** One published web post by its slug, with its body, or only the opening if it is locked. */
  async post(rawHost: string, slug: string) {
    const { publication } = await this.resolve(rawHost);
    return this.postFor(publication.id, slug);
  }

  /** The same for a reader who is signed in to this publication's website. */
  async postFor(publicationId: string, slug: string, tier?: SubscriberTier) {
    const website = await this.prisma.website.findUnique({
      where: { publicationId },
      select: { publishedVersionId: true },
    });
    if (!website?.publishedVersionId)
      throw apiError(
        404,
        'site_not_published',
        'This site has not been published yet',
      );
    const row = await this.prisma.post.findFirst({
      where: this.livePosts(publicationId, slug),
      select: {
        ...POST_SUMMARY,
        publishedVersion: {
          select: { ...POST_SUMMARY.publishedVersion.select, body: true },
        },
      },
    });
    if (!row)
      throw apiError(
        404,
        'post_not_found',
        'No published post has this address',
      );
    return toPublicPost(row, await this.covers(publicationId, [row]), tier);
  }
}
