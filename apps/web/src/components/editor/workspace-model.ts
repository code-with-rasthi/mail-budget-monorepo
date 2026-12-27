import { EMAIL_SECTION_TYPES } from "../../puck/newsletter/widgets.ts";
import type { Data } from "@puckeditor/core";
import { validBuilderProps } from "../../puck/website/builder-model.ts";
import { DIVIDER_LABEL_LIMIT } from "../../puck/shared/divider.ts";
import { MAX_PAGE_CSS_LENGTH } from "../../puck/website/page-custom-css.ts";
import { preserveSiteSettings } from "../../puck/website/site-appearance.ts";
import { ACCOUNT_PANEL, MY_ACCOUNT, accountDesign, accountLabels, accountPageFromHeader } from "./my-account-model.ts";
import { isPaintHex } from "../../puck/shared/palette.ts";

export type WebsitePage = {
  id: string;
  name: string;
  path: string;
  data: Data;
  templatePageId?: string;
};
export type Workspace = {
  schemaVersion: 1;
  templateId: string;
  templateVersion?: number;
  instanceId?: string;
  websiteName?: string;
  brandingRevision?: 1;
  servicesRevision?: 1 | 2;
  advertiseRevision?: 1;
  logoipsumAboutRevision?: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  templateRevision?: number;
  pages: WebsitePage[];
  parts: { header: Data; footer: Data };
  newsletter: Data;
  articleTemplate?: Data;
  activeView: string;
};
export const WORKSPACE_KEY = "budgetly:workspace:flywill:v1";
export const LEGACY_KEY = "budgetly:editor-fixtures:v1";
export const MAX_WEBSITE_PAGES = 200;
export const pageView = (id: string) => `page:${id}`;
export function documentFor(workspace: Workspace, view: string): Data {
  if (view === MY_ACCOUNT) return accountPageFromHeader(workspace.parts.header);
  if (view === "article-template" && workspace.articleTemplate) return workspace.articleTemplate;
  if (view === "newsletter") return workspace.newsletter;
  if (view === "part:header") return workspace.parts.header;
  if (view === "part:footer") return workspace.parts.footer;
  const page = workspace.pages.find((item) => pageView(item.id) === view);
  if (!page) throw new Error("This page no longer exists.");
  return page.data;
}
export function updateDocument(workspace: Workspace, view: string, data: Data): Workspace {
  if (view === MY_ACCOUNT) return saveSiteDocument(workspace, "myAccount", data);
  if (view === "article-template") return { ...workspace, articleTemplate: data };
  if (view === "newsletter") return { ...workspace, newsletter: data };
  if (view.startsWith("part:")) {
    const part = view === "part:header" ? "header" : "footer";
    const next = part === "header" ? preserveSiteSettings(workspace.parts.header, data) : data;
    return { ...workspace, parts: { ...workspace.parts, [part]: next } };
  }
  return {
    ...workspace,
    pages: workspace.pages.map((page) => (pageView(page.id) === view ? { ...page, data } : page)),
  };
}
export function saveSiteDocument(workspace: Workspace, key: "signInModal" | "myAccount", data: Data): Workspace {
  const { header } = workspace.parts;
  const props = { ...header.root.props, [key]: data };
  return {
    ...workspace,
    parts: { ...workspace.parts, header: { ...header, root: { ...header.root, props } } },
  };
}
export function slugPath(name: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `/${slug || "new-page"}`;
}
export function normalizePath(path: string) {
  const value = path.trim().toLowerCase();
  return `/${value.replace(/^\/+|\/+$/g, "")}`;
}
const reserved = new Set([
  "editor",
  "api",
  "preview",
  "templates",
  "_next",
  "admin",
  "assets",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
]);
export function validatePage(
  pages: WebsitePage[],
  name: string,
  rawPath: string,
  exceptId?: string,
): string | null {
  if (!name.trim() || name.trim().length > 80) return "Enter a page name of 1–80 characters.";
  const path = normalizePath(rawPath);
  const home = pages.find((page) => page.id === exceptId)?.path === "/";
  if (home && path !== "/") return "The home page URL must stay /.";
  if (path !== "/" && !/^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(path))
    return "Use letters, numbers and hyphens in the URL, for example /about-us.";
  if (reserved.has(path.split("/")[1])) return "This URL is reserved by the application.";
  if (pages.some((page) => page.id !== exceptId && page.path === path))
    return "A page already uses this URL.";
  return null;
}
export function availablePath(pages: WebsitePage[], requested: string) {
  let base = normalizePath(requested) === "/" ? "/home-copy" : normalizePath(requested);
  const segments = base.split("/");
  if (reserved.has(segments[1])) {
    segments[1] += "-page";
    base = segments.join("/");
  }
  let result = base;
  let index = 2;
  while (pages.some((page) => page.path === result)) result = `${base}-${index++}`;
  return result;
}

// Clone authored blocks, including nested Puck slots, without changing post query IDs.
export function clonePageData(source: Data, prefix: string): Data {
  const data = structuredClone(source);
  const anchors = new Map<string, string>();
  const blockIds = new Map<string, string>();
  let index = 0;
  const walk = (items: unknown[]) => {
    for (const value of items) {
      if (!isRecord(value) || typeof value.type !== "string" || !isRecord(value.props)) continue;
      const props = value.props;
      const originalId = props.id;
      props.id = `${prefix}-${++index}`;
      if (typeof originalId === "string") {
        blockIds.set(originalId, String(props.id));
        anchors.set(originalId, String(props.id));
      }
      if (typeof props.anchor === "string" && props.anchor) {
        const anchor = `${props.anchor}-${prefix}`;
        anchors.set(props.anchor, anchor);
        props.anchor = anchor;
      }
      for (const key of ["content", "left", "right", "third", "fourth", "social"])
        if (Array.isArray(props[key])) walk(props[key]);
    }
  };
  walk(data.content);
  if (data.zones) Object.values(data.zones).forEach(walk);
  const root = data.root.props as Record<string, unknown> | undefined;
  if (root) {
    for (const key of ["headerSectionId", "headerImageId"]) {
      const id = root[key];
      if (typeof id === "string" && blockIds.has(id)) root[key] = blockIds.get(id);
    }
  }
  if (data.zones)
    data.zones = Object.fromEntries(
      Object.entries(data.zones).map(([zone, items]) => {
        const separator = zone.lastIndexOf(":");
        const parent = zone.slice(0, separator);
        return [`${blockIds.get(parent) ?? parent}${zone.slice(separator)}`, items];
      }),
    );
  const links = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(links);
    else if (isRecord(value))
      for (const [key, child] of Object.entries(value)) {
        if (
          (key === "href" || key === "url") &&
          typeof child === "string" &&
          child.startsWith("#") &&
          anchors.has(child.slice(1))
        )
          value[key] = `#${anchors.get(child.slice(1))}`;
        else links(child);
      }
  };
  links(data);
  return data;
}
export function addPage(workspace: Workspace, page: WebsitePage) {
  if (workspace.pages.length >= MAX_WEBSITE_PAGES)
    throw new Error("This local workspace supports up to 200 pages.");
  const error = validatePage(workspace.pages, page.name, page.path);
  if (error) throw new Error(error);
  if (workspace.pages.some((item) => item.id === page.id))
    throw new Error("Page ID already exists.");
  return {
    ...workspace,
    pages: [
      ...workspace.pages,
      { ...page, name: page.name.trim(), path: normalizePath(page.path) },
    ],
    activeView: pageView(page.id),
  };
}
export function renamePage(workspace: Workspace, id: string, name: string, path: string) {
  if (!workspace.pages.some((page) => page.id === id))
    throw new Error("This page no longer exists.");
  const error = validatePage(workspace.pages, name, path, id);
  if (error) throw new Error(error);
  return {
    ...workspace,
    pages: workspace.pages.map((page) =>
      page.id === id ? { ...page, name: name.trim(), path: normalizePath(path) } : page,
    ),
  };
}
export function deletePage(workspace: Workspace, id: string) {
  const page = workspace.pages.find((item) => item.id === id);
  if (!page) throw new Error("This page no longer exists.");
  if (page.path === "/") throw new Error("The home page cannot be deleted.");
  const pages = workspace.pages.filter((item) => item.id !== id);
  return {
    ...workspace,
    pages,
    activeView:
      workspace.activeView === pageView(id)
        ? pageView(pages.find((item) => item.path === "/")!.id)
        : workspace.activeView,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
const websiteTypes = new Set([
  "Testimonials",
  "TeamCarousel",
  "ProcessSteps",
  "Form",
  "CustomHtml",
  "RichText",
  "ArticleBreadcrumbs",
  "ArticleExcerpt",
  "ArticleAuthors",
  "ArticleShare",
  "ArticleByline",
  "ArticleTitle",
  "ArticleMeta",
  "ArticleCover",
  "ArticleBody",
  "Section",
  "Container",
  "Heading",
  "Text",
  "Divider",
  "Image",
  "Logo",
  "Button",
  "Account",
  "Columns",
  "Menu",
  "SubscribeForm",
  "Posts",
  "Carousel",
  "Slide",
  "SocialLinks",
  "SitePart",
]);
const emailTypes = new Set([
  ...EMAIL_SECTION_TYPES, "EmailSection",
  "EmailArticleBody",
  "EmailHeader",
  "EmailText",
  "EmailImage",
  "EmailButton",
  "EmailDivider",
  "EmailFooter",
  "EmailColumns",
  "EmailSocialLinks",
]);
export function validDocument(value: unknown, email = false, account = false): value is Data {
  if (
    !isRecord(value) ||
    !isRecord(value.root) ||
    !isRecord(value.root.props) ||
    !Array.isArray(value.content)
  )
    return false;
  const rootProps = value.root.props;
  if (!email) {
    if (
      ["showHeader", "showFooter"].some(
        (key) => rootProps[key] !== undefined && typeof rootProps[key] !== "boolean",
      )
    )
      return false;
    if (
      rootProps.customCss !== undefined &&
      (typeof rootProps.customCss !== "string" || rootProps.customCss.length > MAX_PAGE_CSS_LENGTH)
    )
      return false;
  }
  const ids = new Set<string>();
  const validBlocks = (items: unknown[], depth = 0): boolean =>
    depth < 40 &&
    items.length < 2000 &&
    items.every((block) => {
      if (
        !isRecord(block) ||
        typeof block.type !== "string" ||
        !((email ? emailTypes : websiteTypes).has(block.type) || (account && depth === 0 && block.type === ACCOUNT_PANEL)) ||
        !isRecord(block.props)
      )
        return false;
      const props = block.props;
      if (typeof props.id !== "string" || !props.id || ids.has(props.id) || !isRecord(props.style))
        return false;
      ids.add(props.id);
      if (block.type === ACCOUNT_PANEL) {
        const { labels, design } = props;
        if (!isRecord(labels) || !isRecord(design)) return false;
        if (!Object.keys(accountLabels).every((key) => typeof labels[key] === "string" && labels[key].length <= 120)) return false;
        if (!Object.entries(accountDesign).every(([key, value]) =>
          typeof value === "string" ? isPaintHex(design[key]) : Number.isFinite(design[key]))) return false;
      }
      if (email && depth > 0 && ["EmailArticleBody", "EmailSection"].includes(block.type)) return false;
      if (!email && !validBuilderProps(block.type, props)) return false;
      if (block.type === "Divider" && props.label !== undefined &&
        (typeof props.label !== "string" || props.label.length > DIVIDER_LABEL_LIMIT)) return false;
      if (
        ["Section", "Container", "Columns", "Slide", "Carousel", "ArticleByline", "EmailSection", "EmailContainer"].includes(
          block.type,
        ) &&
        !Array.isArray(props.content)
      )
        return false;
      if (
        block.type === "EmailColumns" &&
        (!Array.isArray(props.left) || !Array.isArray(props.right))
      )
        return false;
      if (
        ["Heading", "Text", "EmailHeading", "EmailHeader", "EmailText", "EmailFooter"].includes(block.type) &&
        typeof props.text !== "string"
      )
        return false;
      if (
        ["Heading", "Text", "EmailHeading", "EmailText"].includes(block.type) && props.inlineContent !== undefined &&
        (!isRecord(props.inlineContent) || typeof props.inlineContent.html !== "string" || props.inlineContent.html.length > 100000)
      )
        return false;
      if (["Image", "Logo", "EmailImage"].includes(block.type) && typeof props.src !== "string")
        return false;
      if (block.type === "Logo" && typeof props.href !== "string") return false;
      if (["Image", "EmailImage"].includes(block.type) && props.href !== undefined && typeof props.href !== "string") return false;
      if (["Posts", "Carousel"].includes(block.type) && !isRecord(props.query)) return false;
      if (block.type === "Carousel" && (!isRecord(props.settings) || !Array.isArray(props.videos)))
        return false;
      if (
        ["Menu", "SocialLinks"].includes(block.type) &&
        (!Array.isArray(props.items) ||
          !props.items.every(
            (item) =>
              isRecord(item) && typeof item.label === "string" && typeof item.href === "string",
          ))
      )
        return false;
      if (block.type === "SitePart" && props.part !== "header" && props.part !== "footer")
        return false;
      for (const key of ["content", "left", "right", "third", "fourth", "social"])
        if (key in props && (!Array.isArray(props[key]) || !validBlocks(props[key], depth + 1)))
          return false;
      return true;
    });
  if (!validBlocks(value.content)) return false;
  if (account && (value.content.filter((block) => block.type === ACCOUNT_PANEL).length !== 1 ||
    (value.zones !== undefined && (!isRecord(value.zones) || Object.keys(value.zones).length)))) return false;
  if (
    value.zones !== undefined &&
    (!isRecord(value.zones) ||
      !Object.values(value.zones).every((items) => Array.isArray(items) && validBlocks(items)))
  )
    return false;
  return true;
}
export function validWorkspace(value: unknown): value is Workspace {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    typeof value.templateId !== "string" ||
    !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value.templateId) ||
    (value.templateVersion !== undefined &&
      (!Number.isInteger(value.templateVersion) || Number(value.templateVersion) < 1)) ||
    (value.instanceId !== undefined &&
      (typeof value.instanceId !== "string" ||
        !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value.instanceId))) ||
    (value.websiteName !== undefined &&
      (typeof value.websiteName !== "string" ||
        !value.websiteName.trim() ||
        value.websiteName.length > 80)) ||
    (value.brandingRevision !== undefined && value.brandingRevision !== 1) ||
    (value.servicesRevision !== undefined && ![1, 2].includes(value.servicesRevision as number)) ||
    (value.advertiseRevision !== undefined && value.advertiseRevision !== 1) ||
    (value.logoipsumAboutRevision !== undefined && ![1, 2, 3, 4, 5, 6, 7].includes(value.logoipsumAboutRevision as number)) ||
    (value.templateRevision !== undefined &&
      (!Number.isInteger(value.templateRevision) || Number(value.templateRevision) < 0)) ||
    !Array.isArray(value.pages) ||
    !value.pages.length ||
    value.pages.length > MAX_WEBSITE_PAGES ||
    !isRecord(value.parts)
  )
    return false;
  const pages: WebsitePage[] = [];
  for (const page of value.pages) {
    if (
      !isRecord(page) ||
      typeof page.id !== "string" ||
      !page.id ||
      typeof page.name !== "string" ||
      typeof page.path !== "string" ||
      !validDocument(page.data) ||
      pages.some((other) => other.id === page.id) ||
      normalizePath(page.path) !== page.path ||
      validatePage(pages, page.name, page.path)
    )
      return false;
    pages.push(page as WebsitePage);
  }
  if (!validDocument(value.parts.header)) return false;
  const account = (value.parts.header.root.props as Record<string, unknown>).myAccount;
  return (
    pages.filter((page) => page.path === "/").length === 1 &&
    (account === undefined || validDocument(account, false, true)) &&
    validDocument(value.parts.footer) &&
    validDocument(value.newsletter, true) &&
    (value.articleTemplate === undefined || validDocument(value.articleTemplate)) &&
    typeof value.activeView === "string" &&
    [
      "newsletter",
      "part:header",
      "part:footer",
      MY_ACCOUNT,
      ...(value.articleTemplate === undefined ? [] : ["article-template"]),
      ...pages.map((page) => pageView(page.id)),
    ].includes(value.activeView)
  );
}
export type StorageLike = Pick<Storage, "getItem" | "setItem">;
export type LoadResult = {
  workspace: Workspace | null;
  state: "empty" | "saved" | "recovered" | "invalid" | "unavailable";
  raw?: string;
};
function parseWorkspace(raw: string | null): Workspace | null {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    return validWorkspace(value) ? value : null;
  } catch {
    return null;
  }
}
export function createWorkspaceRepository(storage: StorageLike) {
  let expectedRaw: string | null = null;
  return {
    load(): LoadResult {
      try {
        const raw = storage.getItem(WORKSPACE_KEY);
        expectedRaw = raw;
        if (!raw) return { workspace: null, state: "empty" };
        const workspace = parseWorkspace(raw);
        if (workspace) return { workspace, state: "saved" };
        const backup = parseWorkspace(storage.getItem(`${WORKSPACE_KEY}:backup`));
        return backup
          ? { workspace: backup, state: "recovered", raw }
          : { workspace: null, state: "invalid", raw };
      } catch {
        return { workspace: null, state: "unavailable" };
      }
    },
    save(workspace: Workspace, recover = false) {
      if (!validWorkspace(workspace))
        throw new Error("This draft could not be validated. Download it before refreshing.");
      const previous = storage.getItem(WORKSPACE_KEY);
      if (previous !== expectedRaw)
        throw new Error(
          "A different tab changed this workspace. Download this draft, then reload to use the saved version.",
        );
      if (previous && !parseWorkspace(previous)) {
        if (!recover) throw new Error("The saved draft needs recovery before it can be replaced.");
        storage.setItem(`${WORKSPACE_KEY}:recovery`, previous);
      } else if (previous) storage.setItem(`${WORKSPACE_KEY}:backup`, previous);
      const raw = JSON.stringify(workspace);
      storage.setItem(WORKSPACE_KEY, raw);
      expectedRaw = raw;
    },
  };
}
