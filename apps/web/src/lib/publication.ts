import { publicationSiteUrl } from "./site-host.ts";

/** Root domain shown after a publication's subdomain. */
export const SITE_DOMAIN = process.env.NEXT_PUBLIC_SITE_DOMAIN ?? "mailbudget.app";

/** Where readers find a publication's published website. */
export const siteUrl = (slug: string) =>
  publicationSiteUrl(
    slug,
    process.env.NEXT_PUBLIC_SITE_DOMAIN,
    process.env.NODE_ENV === "development",
  );

export const CATEGORIES = [
  "Technology",
  "Business",
  "Culture",
  "Lifestyle",
  "Education",
  "Health",
  "Personal",
  "Other",
];

export type MailingAddress = {
  street: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
};

/** A publication as GET /publications and PATCH /publications/:id return it. */
export interface ApiPublication {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoAssetId: string | null;
  logoUrl: string | null;
  mailingAddress?: string | null;
  mailingAddressFields?: MailingAddress | null;
  brandColor: string;
  category: string | null;
  language: string;
  timezone: string;
  onboardingCompletedAt: string | null;
  role: string;
  permissions: string[];
  /** Absent from an API that doesn't know payments yet. */
  paymentsAvailable?: boolean;
  /** Whether Publinn's own plans are switched on. */
  publinnPlansEnabled?: boolean;
}

/** "Café Weekly!" → "cafe-weekly", trimmed to the API's 40-character limit. */
export function slugify(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}
