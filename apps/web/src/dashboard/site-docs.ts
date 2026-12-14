/**
 * Reading and editing the menus inside a website's header and footer.
 * Those parts are editor (Puck) documents; their links live in `Menu`
 * components as `items: [{ label, href, pageId? }]`.
 */

export interface MenuItem {
  label: string;
  href: string;
  /** Template page key (such as "cloudline-about") the link points to, when it isn't a plain href. */
  pageId?: string;
  [key: string]: unknown;
}
export interface SiteMenu {
  /** Position among the document's menus, in reading order. */
  index: number;
  name: string;
  items: MenuItem[];
}

type Node = { type: string; props: Record<string, unknown> };
const isNode = (v: unknown): v is Node =>
  !!v &&
  typeof v === "object" &&
  typeof (v as Node).type === "string" &&
  !!(v as Node).props &&
  typeof (v as Node).props === "object";

/** Visits every Menu component in document order. */
function eachMenu(value: unknown, visit: (node: Node) => void) {
  if (Array.isArray(value)) {
    for (const v of value) eachMenu(v, visit);
    return;
  }
  if (!value || typeof value !== "object") return;
  if (isNode(value) && value.type === "Menu") visit(value);
  for (const v of Object.values(value)) eachMenu(v, visit);
}

export function findMenus(doc: unknown): SiteMenu[] {
  const menus: SiteMenu[] = [];
  eachMenu(doc, (node) => {
    const items = Array.isArray(node.props.items) ? (node.props.items as MenuItem[]) : [];
    const name = typeof node.props.name === "string" ? node.props.name : "Menu";
    menus.push({ index: menus.length, name, items });
  });
  return menus;
}

/** A copy of `doc` with one menu's links replaced. */
export function setMenuItems<T>(doc: T, index: number, items: MenuItem[]): T {
  const copy = structuredClone(doc);
  let i = 0;
  eachMenu(copy, (node) => {
    if (i++ === index) node.props.items = items;
  });
  return copy;
}

/** "EXPLORE links" → "Explore"; "Header navigation" stays readable. */
export function menuTitle(name: string) {
  const cleaned = name.replace(/\s+links?$/i, "").trim() || name;
  return cleaned === cleaned.toUpperCase()
    ? cleaned.charAt(0) + cleaned.slice(1).toLowerCase()
    : cleaned;
}

/** Where a link goes, for display: its href, or the path of the template page it points to. */
export function linkDestination(item: MenuItem, pagePaths: Record<string, string>) {
  if (item.pageId && pagePaths[item.pageId] !== undefined)
    return pagePaths[item.pageId] + (item.href?.startsWith("#") ? item.href : "");
  return item.href || "/";
}

/** Accepts "/about", "about", "https://…", "mailto:…" or "#section"; returns a usable href. */
export function normalizeHref(raw: string) {
  const value = raw.trim();
  return /^(https?:\/\/|mailto:|\/|#)/.test(value) ? value : "/" + value;
}
