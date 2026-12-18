import { Injectable } from '@nestjs/common';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import { type PuckDocument } from '../documents/puck-document.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SLUG_PATTERN } from '../publications/slug.js';
import { ONBOARDING_FORM } from '../subscribers/onboarding-fields.js';

type Page = {
  id: string;
  title: string;
  path: string;
  seoTitle: string | null;
  seoDescription: string | null;
  data: PuckDocument;
};
type WebsiteSnapshot = {
  pages: Page[];
  parts: {
    header: PuckDocument | null;
    footer: PuckDocument | null;
    articleLayout: PuckDocument | null;
  };
};
type AuthorSnapshot = { id: string; displayName: string; bio: string | null; avatarAssetId: string | null };
type CategorySnapshot = { id: string; name: string; slug: string };

const versionFields = {
  id: true,
  slug: true,
  title: true,
  excerpt: true,
  coverUrl: true,
  coverAssetId: true,
  featured: true,
  readingMinutes: true,
  authors: true,
  categories: true,
  createdAt: true,
} satisfies Prisma.PostVersionSelect;

const visibleVersion = { publishOnWeb: true, audience: 'EVERYONE' } satisfies Prisma.PostVersionWhereInput;
const pathPattern = /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*)?$/;
const articlePath = /^\/articles\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const notFound = () => apiError(404, 'public_page_not_found', 'Published page not found');

function authors(value: Prisma.JsonValue): AuthorSnapshot[] {
  return Array.isArray(value)
    ? value.filter((item): item is Prisma.JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
      .filter((item) => typeof item.id === 'string' && typeof item.displayName === 'string')
      .map((item) => ({
        id: item.id as string,
        displayName: item.displayName as string,
        bio: typeof item.bio === 'string' ? item.bio : null,
        avatarAssetId: typeof item.avatarAssetId === 'string' ? item.avatarAssetId : null,
      }))
    : [];
}

function categories(value: Prisma.JsonValue): CategorySnapshot[] {
  return Array.isArray(value)
    ? value.filter((item): item is Prisma.JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
      .filter((item) => typeof item.id === 'string' && typeof item.name === 'string' && typeof item.slug === 'string')
      .map((item) => ({ id: item.id as string, name: item.name as string, slug: item.slug as string }))
    : [];
}

@Injectable()
export class PublicSitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
  ) {}

  async read(slug: string, path: unknown) {
    if (!SLUG_PATTERN.test(slug) || typeof path !== 'string' || path.length > 210 || !pathPattern.test(path))
      throw notFound();

    const publication = await this.prisma.publication.findUnique({
      where: { slug, deletedAt: null },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        website: {
          select: {
            subscriberOnboardingEnabled: true,
            subscriberOnboardingPageId: true,
            publishedVersion: { select: { snapshot: true } },
          },
        },
      },
    });
    const stored = publication?.website?.publishedVersion?.snapshot;
    if (!publication || !stored) throw notFound();

    const snapshot = stored as unknown as WebsiteSnapshot;
    const page = snapshot.pages.find((candidate) => candidate.path === path);
    const requestedSlug = articlePath.exec(path)?.[1];
    const postFilter = {
      publicationId: publication.id, deletedAt: null, status: 'PUBLISHED',
    } satisfies Prisma.PostWhereInput;
    const article = requestedSlug
      ? await this.prisma.post.findFirst({
          where: { ...postFilter, publishedVersion: { is: { ...visibleVersion, slug: requestedSlug } } },
          select: {
            id: true, publishedAt: true,
            publishedVersion: { select: { ...versionFields, body: true, seoTitle: true, seoDescription: true } },
          },
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        })
      : null;
    if (!article?.publishedVersion && !page) throw notFound();

    const posts = await this.prisma.post.findMany({
      where: { ...postFilter, publishedVersion: { is: visibleVersion } },
      select: { id: true, publishedAt: true, publishedVersion: { select: versionFields } },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    });
    const assetIds = new Set(posts.flatMap(({ publishedVersion }) =>
      publishedVersion?.coverAssetId ? [publishedVersion.coverAssetId] : [],
    ));
    const selectedVersion = article?.publishedVersion;
    if (selectedVersion?.coverAssetId) assetIds.add(selectedVersion.coverAssetId);
    for (const author of selectedVersion ? authors(selectedVersion.authors) : [])
      if (author.avatarAssetId) assetIds.add(author.avatarAssetId);
    const images = assetIds.size
      ? await this.prisma.asset.findMany({
          where: { publicationId: publication.id, id: { in: [...assetIds] }, status: 'READY', deletedAt: null },
          select: { id: true, storageKey: true },
        })
      : [];
    const urls = new Map(images.map(({ id, storageKey }) => [id, this.assets.urlFor(storageKey)]));
    const summarize = (
      id: string,
      publishedAt: Date | null,
      version: Prisma.PostVersionGetPayload<{ select: typeof versionFields }>,
    ) => {
      const byline = authors(version.authors);
      const topics = categories(version.categories);
      return {
        id, slug: version.slug, title: version.title, excerpt: version.excerpt,
        image: (version.coverAssetId && urls.get(version.coverAssetId)) || version.coverUrl || '',
        author: byline.map(({ displayName }) => displayName).join(' & '),
        category: topics[0]?.name ?? '',
        categories: topics,
        readingMinutes: version.readingMinutes,
        featured: version.featured,
        publishedAt: (publishedAt ?? version.createdAt).toISOString(),
      };
    };

    return {
      publication: { id: publication.id, slug: publication.slug, name: publication.name, description: publication.description },
      onboardingFormBlockId:
        page &&
        !selectedVersion &&
        publication.website?.subscriberOnboardingEnabled &&
        page.id === publication.website.subscriberOnboardingPageId
          ? ONBOARDING_FORM.blockId
          : null,
      pages: snapshot.pages.map(({ id, title, path: pagePath }) => ({ id, title, path: pagePath })),
      parts: { header: snapshot.parts.header, footer: snapshot.parts.footer },
      posts: posts.flatMap(({ id, publishedAt, publishedVersion }) =>
        publishedVersion ? [summarize(id, publishedAt, publishedVersion)] : [],
      ),
      content: article && selectedVersion
        ? {
            kind: 'article' as const,
            data: snapshot.parts.articleLayout,
            seoTitle: selectedVersion.seoTitle,
            seoDescription: selectedVersion.seoDescription,
            article: {
              ...summarize(article.id, article.publishedAt, selectedVersion),
              body: selectedVersion.body,
              authors: authors(selectedVersion.authors).map(({ id, displayName, bio, avatarAssetId }) => ({
                id, displayName, bio: bio ?? '', avatarUrl: (avatarAssetId && urls.get(avatarAssetId)) || '',
              })),
            },
          }
        : { kind: 'page' as const, page: page! },
    };
  }
}
