import type { ComponentData, Data } from "@puckeditor/core";

export const cloudlinePreviewPages = [
  { id: "home", name: "Home", path: "/templates/cloudline", sitePath: "/" },
  {
    id: "advertise",
    name: "Advertise",
    path: "/templates/cloudline/advertise",
    sitePath: "/advertise",
  },
  { id: "sponsor", name: "Sponsor", path: "/templates/cloudline/sponsor", sitePath: "/sponsor" },
  { id: "about", name: "About", path: "/templates/cloudline/about", sitePath: "/about" },
  { id: "contact", name: "Contact", path: "/templates/cloudline/contact", sitePath: "/contact" },
  { id: "privacy", name: "Privacy Policy", path: "/templates/cloudline/privacy", sitePath: "/privacy" },
  {
    id: "services",
    name: "Services",
    path: "/templates/cloudline/services",
    sitePath: "/services",
  },
  {
    id: "newsletter",
    name: "Newsletter archive",
    path: "/templates/cloudline/newsletter",
    sitePath: "/newsletter",
  },
  {
    id: "article",
    name: "Article",
    path: "/templates/cloudline/articles/dummy-article-1",
    sitePath: "/articles/dummy-article-1",
  },
] as const;
export type CloudlinePreviewPage = (typeof cloudlinePreviewPages)[number]["id"];

/** Bind shipped placeholder links to page IDs in copies of the default documents. */
export function bindDefaultNavigation(items: ComponentData[]) {
  items.forEach((item) => {
    const props = item.props as Record<string, unknown>;
    if (item.type === "Logo" && props.href === "#home") props.href = "/";
    if (item.type === "Menu" && Array.isArray(props.items))
      props.items = props.items.map((link: { label: string; href: string; pageId?: string }) => {
        const pageId = /^(Home)$/i.test(link.label)
          ? "home"
          : /^Advertise$/i.test(link.label)
            ? "advertise"
            : /^About(?: Us)?$/i.test(link.label)
              ? "about"
              : /^Services$/i.test(link.label)
                ? "services"
                : /^Newsletter$/i.test(link.label)
                  ? "newsletter"
                  : /^Privacy Policy$/i.test(link.label)
                    ? "privacy"
                    : /^Contact$/i.test(link.label)
                      ? "contact"
                      : undefined;
        if (
          pageId &&
          (["#home", "#footer", "#latest", "mailto:hello@example.com"].includes(link.href) ||
            (["services", "advertise"].includes(pageId) && link.href === "#subscribe"))
        )
          return { ...link, pageId, href: "" };
        if (["#latest", "#featured", "#academy", "#subscribe"].includes(link.href))
          return { ...link, pageId: "home" };
        return link;
      });
    for (const key of ["content", "left", "right"])
      if (Array.isArray(props[key])) bindDefaultNavigation(props[key] as ComponentData[]);
  });
}

export function previewHref(href: string) {
  const home = cloudlinePreviewPages[0].path;
  if (href === "#home") return home;
  if (["#latest", "#featured", "#academy"].includes(href)) return `${home}${href}`;
  if (!href.startsWith("/")) return href;
  if (href.startsWith("//")) return "#";
  const [, path, suffix] = href.match(/^([^?#]*)(.*)$/)!;
  const normalized = path.replace(/\/+$/, "") || "/";
  if (/^\/articles\/[a-z0-9-]+$/.test(normalized))
    return `/templates/cloudline${normalized}${suffix}`;
  const page = cloudlinePreviewPages.find(
    (page) => page.sitePath === normalized || page.path === normalized,
  );
  return page ? `${page.path}${suffix}` : "#";
}

/** Build a read-only preview copy. No browser storage or customer document is consulted. */
export function preparePreviewDocument<T extends Data>(source: T): T {
  const copy = structuredClone(source);
  bindDefaultNavigation(copy.content);
  const visit = (items: ComponentData[]) =>
    items.forEach((item) => {
      if (typeof item.props.href === "string") item.props.href = previewHref(item.props.href);
      if (typeof item.props.style?.url === "string")
        item.props.style.url = previewHref(item.props.style.url);
      if (["Menu", "SocialLinks"].includes(item.type) && Array.isArray(item.props.items))
        item.props.items = item.props.items.map((link: { href: string; pageId?: string }) =>
          link.pageId ? link : { ...link, href: previewHref(link.href) },
        );
      for (const key of ["content", "left", "right"])
        if (Array.isArray(item.props[key])) visit(item.props[key]);
    });
  visit(copy.content);
  return copy;
}
