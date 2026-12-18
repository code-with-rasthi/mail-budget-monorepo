import type { Data, DefaultComponents } from "@puckeditor/core";
import { websiteStyle, type WebsiteRoot } from "@/puck/website/model";
import { initialNewsletter } from "@/puck/newsletter/document";
import { websiteTemplates, DEFAULT_WEBSITE_TEMPLATE } from "@/puck/website/templates/registry";
import {
  createWebsiteCopy,
  rebindTemplatePageLinks,
  templatePageTargets,
  upgradeTemplateWorkspace,
} from "@/puck/website/templates/template-model";
import type { Workspace, WebsitePage } from "./workspace-model";

export function defaultPageLayouts(
  templateId = DEFAULT_WEBSITE_TEMPLATE,
  pages: WebsitePage[] = [],
) {
  const template = websiteTemplates.get(templateId) ?? websiteTemplates.get(DEFAULT_WEBSITE_TEMPLATE);
  return rebindTemplatePageLinks(
    template?.layouts.filter(({ id }) => id !== "blank") ?? [],
    templatePageTargets(template, pages),
  );
}
export function blankWebsitePage(): Data<DefaultComponents, WebsiteRoot> {
  return {
    root: {
      props: { title: "Your Publication", background: "#FFFFFF", contentWidth: 1120, gutter: 24 },
    },
    content: [
      {
        type: "SitePart",
        props: { id: "blank-header", name: "Global header", part: "header", style: {} },
      },
      {
        type: "Section",
        props: {
          id: "blank-content",
          name: "Your content",
          style: websiteStyle("Section", { padding: 32, minHeight: 350 }),
          content: [],
        },
      },
      {
        type: "SitePart",
        props: { id: "blank-footer", name: "Global footer", part: "footer", style: {} },
      },
    ],
  };
}
export function createTemplateWorkspace(
  templateId: string,
  newsletter: Data = initialNewsletter,
): Workspace {
  const template = websiteTemplates.get(templateId);
  if (!template) throw new Error("This website template is unavailable.");
  return createWebsiteCopy(template, newsletter, crypto.randomUUID());
}
export function createDefaultWorkspace(legacy?: unknown): Workspace {
  const template = websiteTemplates.get(DEFAULT_WEBSITE_TEMPLATE)!;
  if (legacy && template.importLegacy) return template.importLegacy(legacy);
  return createTemplateWorkspace(template.id);
}
export function upgradeWorkspace(workspace: Workspace): Workspace {
  // Unknown/removed templates retain their saved pages without Cloudline upgrades.
  return upgradeTemplateWorkspace(websiteTemplates.get(workspace.templateId), workspace);
}
