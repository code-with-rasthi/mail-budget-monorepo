import type { ComponentData, Data } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { websiteStyle, type WebsiteBlockType } from "@/puck/website/model";
import {
  flywillWebsite,
  blankWebsite,
  flywillHeader,
  flywillFooter,
} from "@/puck/website/templates/flywill/document";
import { initialNewsletter } from "@/puck/newsletter/document";
import { clonePageData, pageView, validDocument, type Workspace } from "./workspace-model";
import { migrateFlywillWorkspace } from "@/puck/website/templates/flywill/migrations";

function block(
  type: WebsiteBlockType,
  id: string,
  props: Record<string, unknown>,
  style = {},
): ComponentData {
  return {
    type,
    props: {
      ...structuredClone(websiteConfig.components[type].defaultProps),
      id,
      name: id,
      style: websiteStyle(type, style),
      ...props,
    },
  };
}
function starter(id: string, title: string, text: string, extra: ComponentData[] = []): Data {
  const data = clonePageData(blankWebsite, id);
  data.root.props = { ...data.root.props, title };
  data.content = [
    data.content[0],
    block(
      "Section",
      `${id}-section`,
      {
        name: title,
        content: [
          block(
            "Container",
            `${id}-container`,
            {
              name: "Page content",
              content: [
                block(
                  "Heading",
                  `${id}-heading`,
                  { name: title, text: title, level: "h1" },
                  { fontSize: 42, weight: "Semibold" },
                ),
                block(
                  "Text",
                  `${id}-intro`,
                  { name: "Introduction", text },
                  { fontSize: 18, lineHeight: 1.6 },
                ),
                ...extra,
              ],
            },
            { contentWidth: true, gap: 28 },
          ),
        ],
      },
      { paddingTop: 72, paddingBottom: 96, minHeight: 460 },
    ),
    data.content[data.content.length - 1],
  ];
  return data;
}
export function defaultPageLayouts() {
  return [
    { id: "blank", name: "Blank page", data: blankWebsite },
    { id: "home", name: "Flywill Home", data: flywillWebsite },
    {
      id: "about",
      name: "About",
      data: starter(
        "about",
        "About Flywill",
        "We help curious people understand AI and put it to work. Tell readers about your publication, the people behind it, and what they can expect.",
      ),
    },
    {
      id: "newsletter",
      name: "Newsletter archive",
      data: starter(
        "archive",
        "The latest from Flywill",
        "Explore our latest stories. These sample articles will be replaced by your publication’s articles when the backend is connected.",
        [
          block("Posts", "archive-posts", {
            name: "Latest articles",
            layout: "grid",
            query: { source: "latest", count: 9, order: "newest", category: "", ids: [] },
          }),
        ],
      ),
    },
    {
      id: "contact",
      name: "Contact",
      data: starter(
        "contact",
        "Let’s talk",
        "Add your publication’s contact details here, including the best way for readers, partners and advertisers to reach you.",
      ),
    },
    {
      id: "privacy",
      name: "Privacy",
      data: starter(
        "privacy",
        "Privacy policy",
        "Starter page — replace this text with your publication’s privacy policy before publishing. Describe your data collection, email subscriptions and the services you use.",
      ),
    },
  ];
}
export function createDefaultWorkspace(legacy?: unknown): Workspace {
  const layouts = defaultPageLayouts();
  const workspace: Workspace = {
    schemaVersion: 1,
    templateId: "flywill",
    activeView: pageView("home"),
    pages: [
      { id: "home", name: "Flywill Home", path: "/", data: structuredClone(flywillWebsite) },
      ...["about", "newsletter", "contact", "privacy"].map((id) => ({
        id,
        name: layouts.find((layout) => layout.id === id)!.name,
        path: `/${id}`,
        data: structuredClone(layouts.find((layout) => layout.id === id)!.data),
      })),
    ],
    parts: { header: structuredClone(flywillHeader), footer: structuredClone(flywillFooter) },
    newsletter: structuredClone(initialNewsletter),
  };
  // The experimental editor had no persistence. Its temporary handoff captures any open draft.
  const snapshot = legacy as
    { source?: string; documents?: Record<string, unknown>; active?: string } | undefined;
  if (snapshot?.source === "editor-fixtures" && snapshot.documents) {
    const docs = snapshot.documents;
    if (validDocument(docs.home)) workspace.pages[0].data = docs.home;
    if (validDocument(docs.header)) workspace.parts.header = docs.header;
    if (validDocument(docs.footer)) workspace.parts.footer = docs.footer;
    if (validDocument(docs.newsletter, true)) workspace.newsletter = docs.newsletter;
    if (validDocument(docs.blank) && JSON.stringify(docs.blank) !== JSON.stringify(blankWebsite))
      workspace.pages.push({
        id: "legacy-blank",
        name: "Blank page",
        path: "/blank",
        data: docs.blank,
      });
    if (snapshot.active === "newsletter") workspace.activeView = "newsletter";
    else if (snapshot.active === "header" || snapshot.active === "footer")
      workspace.activeView = `part:${snapshot.active}`;
    else if (
      snapshot.active === "blank" &&
      workspace.pages.some((page) => page.id === "legacy-blank")
    )
      workspace.activeView = pageView("legacy-blank");
  }
  // Link the starter navigation to stable page IDs; user-authored custom URLs stay intact.
  const linkDefaults = (items: ComponentData[]) =>
    items.forEach((item) => {
      const props = item.props as Record<string, unknown>;
      if (item.type === "Logo" && props.href === "#home") props.href = "/";
      if (item.type === "Menu" && Array.isArray(props.items))
        props.items = props.items.map((link: { label: string; href: string; pageId?: string }) => {
          const pageId = /^(Home)$/i.test(link.label)
            ? "home"
            : /^About(?: Us)?$/i.test(link.label)
              ? "about"
              : /^Newsletter$/i.test(link.label)
                ? "newsletter"
                : /^Privacy Policy$/i.test(link.label)
                  ? "privacy"
                  : /^Contact$/i.test(link.label)
                    ? "contact"
                    : undefined;
          if (
            pageId &&
            ["#home", "#footer", "#latest", "mailto:hello@example.com"].includes(link.href)
          )
            return { ...link, pageId, href: "" };
          if (["#latest", "#featured", "#academy", "#subscribe"].includes(link.href))
            return { ...link, pageId: "home" };
          return link;
        });
      for (const key of ["content", "left", "right"])
        if (Array.isArray(props[key])) linkDefaults(props[key] as ComponentData[]);
    });
  linkDefaults(workspace.parts.header.content);
  linkDefaults(workspace.parts.footer.content);
  return upgradeFlywillWorkspace(workspace);
}

export function upgradeFlywillWorkspace(workspace: Workspace) {
  return migrateFlywillWorkspace(workspace, flywillFooter);
}
