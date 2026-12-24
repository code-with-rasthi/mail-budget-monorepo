import type { ComponentData, Data } from "@puckeditor/core";
import {
  pageView,
  validDocument,
  validWorkspace,
  type Workspace,
  type WebsitePage,
} from "../../../components/editor/workspace-model.ts";

export type TemplateAsset = { id: string; name: string; src: string };
export type TemplatePreset = { id: string; name: string; blocks: ComponentData[] };
export type TemplateSection = TemplatePreset & {
  category: string;
  description: string;
  preview: string;
};
export type CatalogSection = TemplateSection & { templateId: string; templateName: string };
export type WebsiteTemplate = {
  id: string;
  aliases?: string[];
  version: number;
  name: string;
  description: string;
  tone: string;
  previewHref: string;
  pages: { id: string; name: string; path: string; data: Data }[];
  layouts: { id: string; name: string; data: Data }[];
  parts: { header: Data; footer: Data };
  articleTemplate: Data;
  presets: TemplatePreset[];
  sections: TemplateSection[];
  assets: TemplateAsset[];
  blockDefaults: Record<string, Record<string, unknown>>;
  workspaceDefaults?: Pick<
    Workspace,
    "brandingRevision" | "servicesRevision" | "advertiseRevision" | "logoipsumAboutRevision" | "templateRevision"
  >;
  upgrade?: (workspace: Workspace) => Workspace;
  importLegacy?: (legacy: unknown) => Workspace;
};

const idPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
export function validTemplateId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

/** Legacy compatibility jobs apply only to unversioned experiments. An owned,
 * versioned website is not replaced when its source template is updated. */
export function upgradeTemplateWorkspace(
  template: WebsiteTemplate | undefined,
  workspace: Workspace,
): Workspace {
  if (
    !template ||
    workspace.templateVersion !== undefined ||
    (workspace.templateId !== template.id && !template.aliases?.includes(workspace.templateId))
  )
    return workspace;
  return template.upgrade?.(workspace) ?? workspace;
}

export function templatePageTargets(
  template: WebsiteTemplate | undefined,
  pages: WebsitePage[],
  matchPath = false,
): Record<string, string> {
  return Object.fromEntries(
    (template?.pages ?? []).flatMap((source) => {
      const target = pages.find(
        (page) => page.templatePageId === source.id || page.id === source.id,
      ) ?? (matchPath ? pages.find((page) => page.path === source.path) : undefined);
      return target ? [[source.id, target.id]] : [];
    }),
  );
}

export function websiteSectionCatalog(templates: WebsiteTemplate[], currentTemplateId?: string): CatalogSection[] {
  const categories = ["Heroes", "Articles", "CTA", "Forms", "About"];
  const categoryRank = (category: string) => {
    const index = categories.indexOf(category);
    return index < 0 ? categories.length : index;
  };
  return templates.flatMap((template) => template.sections.map((section) => ({
    ...section,
    id: `${template.id}/${section.id}`,
    templateId: template.id,
    templateName: template.name,
  }))).sort((a, b) =>
    categoryRank(a.category) - categoryRank(b.category) ||
    Number(b.templateId === currentTemplateId) - Number(a.templateId === currentTemplateId) ||
    Number(b.id.endsWith("/hero")) - Number(a.id.endsWith("/hero")),
  );
}
export function rebindTemplatePageLinks<T>(source: T, targets: Record<string, string>): T {
  const value = structuredClone(source);
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object")
      for (const [key, child] of Object.entries(value)) {
        if (key === "pageId" && typeof child === "string" && targets[child])
          (value as Record<string, unknown>)[key] = targets[child];
        else visit(child);
      }
  };
  visit(value);
  return value;
}

function freeze(value: unknown) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.values(value).forEach(freeze);
  Object.freeze(value);
}
/** The registry owns detached, immutable masters. Editor data is always copied. */
export function createTemplateRegistry(definitions: WebsiteTemplate[]) {
  const entries = new Map<string, WebsiteTemplate>();
  const aliases = new Map<string, string>();
  for (const definition of definitions) {
    if (!validTemplateId(definition.id) || entries.has(definition.id) || aliases.has(definition.id))
      throw new Error("Template IDs must be unique slugs.");
    const { upgrade, importLegacy, ...data } = definition;
    const template = { ...structuredClone(data), upgrade, importLegacy };
    if (!Number.isInteger(template.version) || template.version < 1 || !template.name.trim())
      throw new Error("A template needs a name and positive version.");
    if (
      template.pages.filter((page) => page.path === "/").length !== 1 ||
      new Set(template.pages.map((page) => page.id)).size !== template.pages.length ||
      new Set(template.pages.map((page) => page.path)).size !== template.pages.length
    )
      throw new Error("A template needs one home page and unique pages.");
    if (
      ![
        ...template.pages.map((page) => page.data),
        ...template.layouts.map((layout) => layout.data),
        template.parts.header,
        template.parts.footer,
        template.articleTemplate,
      ].every((data) => validDocument(data))
    )
      throw new Error("Invalid website template document.");
    if (
      !template.layouts.some((layout) => layout.id === "blank") ||
      new Set(template.layouts.map((layout) => layout.id)).size !== template.layouts.length
    )
      throw new Error("A template needs a blank layout and unique layout IDs.");
    if (
      new Set(template.presets.map((preset) => preset.id)).size !== template.presets.length ||
      new Set(template.sections.map((section) => section.id)).size !== template.sections.length
    )
      throw new Error("Template preset IDs must be unique within a template.");
    if (
      ![...template.presets, ...template.sections].every(
        (preset) =>
          preset.blocks.length && validDocument({ root: { props: {} }, content: preset.blocks }),
      )
    )
      throw new Error("Invalid template preset blocks.");
    if (
      !template.sections.every((section) =>
        section.blocks.every((block) => ["Section", "Container"].includes(block.type)),
      )
    )
      throw new Error("Section presets must contain sections or containers.");
    for (const alias of template.aliases ?? []) {
      if (
        !validTemplateId(alias) ||
        alias === template.id ||
        aliases.has(alias) ||
        entries.has(alias)
      )
        throw new Error("Template aliases must be unique.");
      aliases.set(alias, template.id);
    }
    freeze(template);
    entries.set(template.id, template);
  }
  return {
    list: () => [...entries.values()],
    get: (id: string) => entries.get(aliases.get(id) ?? id),
  };
}

/** Regenerate Puck IDs across the website; preserve authored anchors and rebind
 * page links and legacy slot-zone keys. Header/footer documents stay shared only
 * within this website copy. */
export function createWebsiteCopy(
  template: WebsiteTemplate,
  newsletter: Data,
  instanceId: string,
): Workspace {
  if (!validTemplateId(instanceId)) throw new Error("Invalid website copy ID.");
  const pageIds = new Map(template.pages.map((page) => [page.id, `${instanceId}-${page.id}`]));
  const documents = structuredClone([
    ...template.pages.map((page) => page.data),
    template.parts.header,
    template.parts.footer,
    template.articleTemplate,
  ]);
  const explicitAnchors = new Set<string>(),
    globalIds = new Map<string, string>();
  const localIds = documents.map(() => new Map<string, string>());
  let counter = 0;
  const visit = (items: ComponentData[], doc: number) => {
    for (const item of items) {
      const oldId = item.props.id,
        nextId = `${instanceId}-block-${++counter}`;
      localIds[doc].set(oldId, nextId);
      globalIds.set(oldId, nextId);
      item.props.id = nextId;
      if (item.props.anchor) explicitAnchors.add(item.props.anchor);
      for (const key of ["content", "left", "right"])
        if (Array.isArray(item.props[key])) visit(item.props[key], doc);
    }
  };
  documents.forEach((document, index) => {
    visit(document.content, index);
    if (document.zones) Object.values(document.zones).forEach((items) => visit(items, index));
  });
  const links = (value: unknown, ids: Map<string, string>) => {
    if (Array.isArray(value)) value.forEach((item) => links(item, ids));
    else if (value && typeof value === "object")
      for (const [key, child] of Object.entries(value)) {
        const object = value as Record<string, unknown>;
        if (key === "pageId" && typeof child === "string" && pageIds.has(child))
          object[key] = pageIds.get(child);
        else if (
          ["href", "url"].includes(key) &&
          typeof child === "string" &&
          child.startsWith("#") &&
          !explicitAnchors.has(child.slice(1))
        ) {
          const id = ids.get(child.slice(1)) ?? globalIds.get(child.slice(1));
          if (id) object[key] = `#${id}`;
        } else links(child, ids);
      }
  };
  documents.forEach((document, index) => {
    if (document.zones)
      document.zones = Object.fromEntries(
        Object.entries(document.zones).map(([key, items]) => {
          const separator = key.lastIndexOf(":"),
            parent = key.slice(0, separator);
          return [`${localIds[index].get(parent) ?? parent}${key.slice(separator)}`, items];
        }),
      );
    links(document, localIds[index]);
  });
  const count = template.pages.length;
  const workspace: Workspace = {
    schemaVersion: 1,
    templateId: template.id,
    templateVersion: template.version,
    instanceId,
    websiteName: `${template.name} website`,
    ...template.workspaceDefaults,
    pages: template.pages.map((page, index) => ({
      id: pageIds.get(page.id)!,
      templatePageId: page.id,
      name: page.name,
      path: page.path,
      data: documents[index],
    })),
    parts: { header: documents[count], footer: documents[count + 1] },
    articleTemplate: documents[count + 2],
    newsletter: structuredClone(newsletter),
    activeView: pageView(pageIds.get(template.pages.find((page) => page.path === "/")!.id)!),
  };
  if (!validWorkspace(workspace))
    throw new Error("This template could not create a valid website.");
  return workspace;
}
