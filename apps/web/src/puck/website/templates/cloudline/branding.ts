import type { Data } from "@puckeditor/core";
import type { Workspace } from "../../../../components/editor/workspace-model";
import type { ContentLibrary } from "../../../../content/model";
import { upgradeArticleLayout } from "../../../../content/article-layout.ts";
const replacements: Record<string, string> = {
  "Flywill AI — Template Preview": "Cloudline — Template Preview",
  "Flywill AI website template demonstration.": "Your Publication website template demonstration.",
  "Flywill AI — Article Template Preview": "Cloudline — Article Template Preview",
  "Flywill AI — Newsletter Archive Template Preview":
    "Cloudline — Newsletter Archive Template Preview",
  "The default Flywill newsletter archive with placeholder articles.":
    "The default Cloudline newsletter archive with placeholder articles.",
  "Flywill section preview": "Cloudline section preview",
  "Flywill AI": "Your Publication",
  "Flywill template assets. Select an Image or Logo to replace its source.":
    "Cloudline template assets. Select an Image or Logo to replace its source.",
  "The latest from Flywill": "The latest from Your Publication",
  "Flywill Home": "Cloudline Home",
  "About Flywill": "About Your Publication",
  "A sample story for the Flywill newsletter and website.":
    "A sample story for your publication’s newsletter and website.",
  "Flywill hero": "Cloudline hero",
  "Get clear AI updates, discover tools for your work, & build practical skills with Flywill.":
    "Get clear AI updates, discover tools for your work, & build practical skills with Your Publication.",
  "© 2026 Flywill AI. All rights reserved.": "© 2026 Your Publication. All rights reserved.",
  "Flywill preview pages": "Cloudline preview pages",
  "Flywill default template preview": "Cloudline default template preview",
};

/** Only shipped copy and first-party asset paths change; authored prose and stable IDs stay intact. */
function rebrand<T>(source: T): T {
  const copy = structuredClone(source);
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const props = record.props as { src?: string; style?: { width?: number } } | undefined;
    if (
      record.type === "Logo" &&
      props?.src === "/templates/flywill/brand/logo.svg" &&
      props.style
    ) {
      if (props.style.width === 114) props.style.width = 200;
      else if (props.style.width === 155) props.style.width = 220;
    }
    for (const [key, child] of Object.entries(record)) {
      if (["id", "anchor", "pageId", "publicationId", "templateId", "authorIds"].includes(key))
        continue;
      if (typeof child === "string")
        record[key] =
          child.replace(/^\/templates\/flywill(?=\/|[?#]|$)/, "/templates/cloudline") !== child
            ? child.replace(/^\/templates\/flywill(?=\/|[?#]|$)/, "/templates/cloudline")
            : (replacements[child] ?? child);
      else visit(child);
    }
  };
  visit(copy);
  return copy;
}
export function upgradeCloudlineBranding(
  workspace: Workspace,
  about: { previous: Data; next: Data },
): Workspace {
  if (workspace.brandingRevision === 1) return workspace;
  const copy = structuredClone(workspace);
  const page = copy.pages.find((item) => item.id === "about");
  if (page) page.data = upgradeArticleLayout(page.data, about.previous, about.next);
  const next = rebrand(copy);
  return { ...next, templateId: "cloudline", brandingRevision: 1 };
}
export function upgradeContentBranding(library: ContentLibrary): ContentLibrary {
  if (library.brandingRevision === 1) return library;
  return { ...rebrand(library), brandingRevision: 1 };
}
