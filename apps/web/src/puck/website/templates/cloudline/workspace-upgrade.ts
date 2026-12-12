import type { ComponentData, Data } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { websiteStyle, type WebsiteBlockType } from "@/puck/website/model";
import {
  cloudlineWebsite,
  blankWebsite,
  cloudlineHeader,
  cloudlineFooter,
  cloudlineArchive,
  cloudlineAbout,
} from "@/puck/website/templates/cloudline/document";
import { initialNewsletter } from "@/puck/newsletter/document";
import {
  clonePageData,
  pageView,
  validDocument,
  type Workspace,
} from "@/components/editor/workspace-model";
import { migrateCloudlineWorkspace } from "@/puck/website/templates/cloudline/migrations";
import { bindDefaultNavigation } from "@/puck/website/templates/cloudline/navigation";
import {
  cloudlineArticle,
  legacyCloudlineArticle,
} from "@/puck/website/templates/cloudline/article";
import { upgradeArticleLayout } from "@/content/article-layout";
import { upgradeCloudlineBranding } from "@/puck/website/templates/cloudline/branding";
import { cloudlineServices } from "@/puck/website/templates/cloudline/services";
import { upgradeServicesWorkspace } from "@/puck/website/templates/cloudline/services-upgrade";
import { cloudlineAdvertise, cloudlineSponsor } from "@/puck/website/templates/cloudline/advertise";
import { upgradeAdvertiseWorkspace } from "@/puck/website/templates/cloudline/advertise-upgrade";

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
      style: websiteStyle(type, { ...style, styleVersion: 1 }),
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
function previousArchiveStarter() {
  const data = starter(
    "archive",
    "The latest from Flywill",
    "Explore our latest stories. These sample articles will be replaced by your publication’s articles when the backend is connected.",
    [
      block("Posts", "archive-posts", {
        name: "Latest articles",
        layout: "grid",
        query: {
          source: "latest",
          count: 9,
          order: "newest",
          category: "",
          ids: [],
        },
      }),
    ],
  );
  const posts = data.content[1].props.content[0].props.content.find(
    (item: ComponentData) => item.type === "Posts",
  );
  delete posts.props.dataSource;
  delete posts.props.archive;
  return data;
}
export function cloudlinePageLayouts() {
  return [
    { id: "blank", name: "Blank page", data: blankWebsite },
    { id: "home", name: "Cloudline Home", data: cloudlineWebsite },
    { id: "services", name: "Services", data: cloudlineServices },
    { id: "advertise", name: "Advertise", data: cloudlineAdvertise },
    { id: "sponsor", name: "Sponsor", data: cloudlineSponsor },
    {
      id: "about",
      name: "About",
      data: cloudlineAbout,
    },
    {
      id: "newsletter",
      name: "Newsletter archive",
      data: cloudlineArchive,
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
export function createLegacyCloudlineWorkspace(legacy?: unknown): Workspace {
  const layouts = cloudlinePageLayouts();
  const workspace: Workspace = {
    schemaVersion: 1,
    templateId: "cloudline",
    activeView: pageView("home"),
    pages: [
      {
        id: "home",
        name: "Cloudline Home",
        path: "/",
        data: structuredClone(cloudlineWebsite),
      },
      ...["about", "newsletter", "services", "advertise", "sponsor", "contact", "privacy"].map(
        (id) => ({
          id,
          name: layouts.find((layout) => layout.id === id)!.name,
          path: `/${id}`,
          data: structuredClone(layouts.find((layout) => layout.id === id)!.data),
        }),
      ),
    ],
    parts: {
      header: structuredClone(cloudlineHeader),
      footer: structuredClone(cloudlineFooter),
    },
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
  bindDefaultNavigation(workspace.parts.header.content);
  bindDefaultNavigation(workspace.parts.footer.content);
  return upgradeCloudlineWorkspace(workspace);
}

export function upgradeCloudlineWorkspace(workspace: Workspace): Workspace {
  const migrated = migrateCloudlineWorkspace(workspace, cloudlineFooter, {
    previous: previousArchiveStarter(),
    next: cloudlineArchive,
  });
  const articleTemplate = upgradeArticleLayout(
    migrated.articleTemplate,
    legacyCloudlineArticle,
    cloudlineArticle,
  );
  return upgradeAdvertiseWorkspace(
    upgradeServicesWorkspace(
      upgradeCloudlineBranding(
        articleTemplate === migrated.articleTemplate ? migrated : { ...migrated, articleTemplate },
        {
          previous: starter(
            "about",
            "About Flywill",
            "We help curious people understand AI and put it to work. Tell readers about your publication, the people behind it, and what they can expect.",
          ),
          next: cloudlineAbout,
        },
      ),
      cloudlineServices,
    ),
    cloudlineAdvertise,
    cloudlineSponsor,
  );
}
