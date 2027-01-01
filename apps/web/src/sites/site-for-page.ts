import type { Data } from "@puckeditor/core";
import type { PublicSite } from "./site-api";

const EMPTY: Data = { root: { props: {} }, content: [] };
type SharedParts = Pick<PublicSite["website"]["parts"], "header" | "footer">;

function usesPosts(value: unknown, parts?: SharedParts): boolean {
  if (!value || typeof value !== "object") return false;
  const { type, props } = value as { type?: string; props?: Record<string, unknown> };
  // Related articles and custom queries are both Posts blocks. Keep the full list for their filters.
  if (type === "Posts" || (type === "Carousel" && props?.source !== "videos" && props?.source !== "custom"))
    return true;
  if (type === "SitePart" && parts && (props?.part === "header" || props?.part === "footer"))
    return documentUsesPosts(parts[props.part]);
  return Object.values(value).some((child) => usesPosts(child, parts));
}

function documentUsesPosts(data: Data | null, parts?: SharedParts): boolean {
  // Both current slots and legacy Puck zones can contain article lists.
  return usesPosts(data?.content, parts) || usesPosts(data?.zones, parts);
}

/** Props shared by the public client views. The route passes the rendered document separately. */
export function siteForPage(site: PublicSite, data: Data, pagePath?: string): PublicSite {
  const { pages, parts, forms, onboarding } = site.website;
  const pageId = pages.find(({ path }) => path === pagePath)?.id;
  const pageForms = pageId && forms?.[pageId];
  const header = parts.header;
  const headerProps: NonNullable<Data["root"]["props"]> & { myAccount?: Data; signInModal?: Data } = {
    ...header?.root.props,
  };
  // This document is only read on the server by the My account route.
  delete headerProps.myAccount;

  return {
    ...site,
    website: {
      ...site.website,
      pages: pages.map((page) => ({ ...page, data: EMPTY })),
      parts: {
        header: header && { ...header, root: { ...header.root, props: headerProps } },
        footer: parts.footer,
        articleLayout: null,
      },
      forms: pageId && pageForms ? { [pageId]: pageForms } : undefined,
      onboarding: onboarding && onboarding.pageId === pageId ? onboarding : null,
    },
    // The modal can open even on pages without a header reference, e.g. from an article paywall.
    posts: documentUsesPosts(data, parts) || usesPosts(headerProps.signInModal) ? site.posts : [],
  };
}
