import { contentUrl } from "../../content/render.ts";
import { SIGN_IN_MODAL_HREF } from "../../puck/website/modal-link.ts";

export type LinkDestination = { href: string; pageId?: string; newTab?: boolean };
export type LinkPage = { id: string; name: string; path: string };
export type LinkMode = "page" | "address" | "email" | "modal";

export function pageAddress(path: string, origin?: string) {
  return path.startsWith("/")
    ? contentUrl(path, origin ? { baseUrl: origin } : { web: true })
    : null;
}

export function linkedPage(value: LinkDestination, pages: readonly LinkPage[], origin?: string) {
  if (value.pageId) return pages.find(({ id }) => id === value.pageId);
  const [address] = value.href.split("#");
  return pages.find((page) => pageAddress(page.path, origin) === address);
}

export function saveDestination({
  mode,
  page,
  address,
  email,
  fragment,
  newTab,
  origin,
  keepPageId,
  absolute,
  allowSignInModal,
}: {
  mode: LinkMode;
  page?: LinkPage;
  address: string;
  email: string;
  fragment: string;
  newTab: boolean;
  origin?: string;
  keepPageId?: boolean;
  absolute?: boolean;
  allowSignInModal?: boolean;
}): LinkDestination | null {
  if (mode === "modal") {
    return allowSignInModal && !absolute ? { href: SIGN_IN_MODAL_HREF, newTab: false } : null;
  }
  if (mode === "page") {
    if (!page || (absolute && !origin)) return null;
    const hash = fragment.trim().replace(/^#/, "");
    const href = pageAddress(page.path + (hash ? `#${hash}` : ""), origin);
    return href ? { href, pageId: keepPageId ? page.id : undefined, newTab } : null;
  }
  const value = mode === "email" ? email.trim().replace(/^mailto:/i, "") : address;
  if (mode === "email" && !/^[^\s@,?]+@[^\s@,?]+(?:,[^\s@,?]+@[^\s@,?]+)*(?:\?.*)?$/.test(value))
    return null;
  const href = contentUrl(
    mode === "email" ? `mailto:${value}` : value,
    absolute ? { baseUrl: origin } : { web: true },
  );
  return href ? { href, newTab } : null;
}
