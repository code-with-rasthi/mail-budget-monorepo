import type { Prisma } from '../generated/prisma/client.js';

/** A publication's own website domain, chosen the way its site is served (public-sites). */
export const websiteDomain = {
  where: { purpose: 'WEBSITE', status: 'VERIFIED' },
  orderBy: { verifiedAt: 'asc' },
  select: { hostname: true },
  take: 1,
} satisfies Prisma.Publication$domainsArgs;

/** Where readers see the website: its own domain once verified, else its free address. */
export const siteAddress = (
  publication: { slug: string; domains: { hostname: string }[] },
  platformDomain: string,
) =>
  `https://${publication.domains[0]?.hostname ?? `${publication.slug}.${platformDomain}`}`;
