import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublicSitesService } from '../public-sites/public-sites.service.js';
import type { EmailLinkCheck } from './workflow-validation.js';

/** Pages that every published website has. */
const BUILT_IN_PATHS = new Set(['/my-account', '/subscribe/plan']);

export interface LinkCheck {
  stepId: string;
  blockId: string;
  url: string;
  syntax: 'valid' | 'blank' | 'unsafe';
  /** For links to this publication's website: whether the page exists. Null for any other link. */
  internal: 'valid' | 'missing' | 'unknown' | null;
  /** Web addresses are never opened, so `unverified`. Null for mailto: and the like. */
  reachability: 'unverified' | null;
}

/** Checks links as far as the database can tell. It never opens an address. */
@Injectable()
export class WorkflowLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: PublicSitesService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async check(publicationId: string, links: (EmailLinkCheck & { stepId: string })[]): Promise<LinkCheck[]> {
    const { slug, domains, website } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: {
        slug: true,
        domains: { where: { purpose: 'WEBSITE', status: 'VERIFIED' }, select: { hostname: true } },
        website: { select: { publishedVersion: { select: { snapshot: true } } } },
      },
    });
    const hosts = new Set([
      `${slug}.${this.config.get('SITE_DOMAIN', { infer: true })}`,
      ...domains.map((d) => d.hostname.toLowerCase()),
    ]);
    const snapshot = website?.publishedVersion?.snapshot as { pages?: { path: string; type?: string }[] } | undefined;
    const pages = new Set(snapshot?.pages?.filter((p) => p.type !== 'POST').map((p) => p.path));

    const pathOf = ({ url, status }: EmailLinkCheck) => {
      if (status !== 'unverified') return null;
      const { hostname, pathname } = new URL(url);
      return hosts.has(hostname) ? decoded(pathname).replace(/(?<=.)\/+$/, '') : null;
    };
    const slugs = links.flatMap((link) => articleSlug(pathOf(link)) ?? []);
    const posts = slugs.length
      ? await this.prisma.post.findMany({
          where: this.sites.livePosts(publicationId, { in: slugs }),
          select: { publishedVersion: { select: { slug: true } } },
        })
      : [];
    const live = new Set(posts.map((p) => p.publishedVersion!.slug));

    const internal = (path: string | null): LinkCheck['internal'] => {
      if (path === null) return null;
      if (!snapshot) return 'missing';
      const post = articleSlug(path);
      if (pages.has(path) || BUILT_IN_PATHS.has(path) || (post && live.has(post))) return 'valid';
      // Not pages of the website document, so the database can't tell.
      return /^\/subscribe\/|\.[^/]+$/.test(path) ? 'unknown' : 'missing';
    };
    return links.map((link) => ({
      stepId: link.stepId,
      blockId: link.blockId,
      url: link.url,
      syntax: link.status === 'blank' || link.status === 'unsafe' ? link.status : 'valid',
      internal: internal(pathOf(link)),
      reachability: link.status === 'unverified' ? 'unverified' : null,
    }));
  }
}

const articleSlug = (path: string | null) => /^\/articles\/([^/]+)$/.exec(path ?? '')?.[1];

function decoded(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
