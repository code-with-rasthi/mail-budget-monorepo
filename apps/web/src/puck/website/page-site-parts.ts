import type { ComponentData, Data } from "@puckeditor/core";
import { defaultBlockStyle } from "../../components/editor/mock-data.ts";

export type WebsiteSitePart = "header" | "footer";
export type PageSitePartVisibility = { showHeader?: boolean; showFooter?: boolean };
type PagePartSettings = PageSitePartVisibility & { partOnly?: boolean };

function visibilityKey(part: WebsiteSitePart) {
  return part === "header" ? "showHeader" : "showFooter";
}

function pageBlocks(data: Data): ComponentData[] {
  const blocks: ComponentData[] = [];
  const pending = [...data.content, ...Object.values(data.zones ?? {}).flat()];
  while (pending.length) {
    const block = pending.pop()!;
    blocks.push(block);
    for (const slot of ["content", "left", "right"])
      if (Array.isArray(block.props[slot])) pending.push(...block.props[slot]);
  }
  return blocks;
}

/** Absence of settings preserves the page's existing references, including standalone pages. */
export function pageShowsSitePart(data: Data, part: WebsiteSitePart): boolean {
  const settings = data.root.props as PagePartSettings;
  return (
    settings?.[visibilityKey(part)] !== false &&
    pageBlocks(data).some((block) => block.type === "SitePart" && block.props.part === part)
  );
}

/** Shared by the editing canvas and every website Render consumer. */
export function pageSitePartAttributes(value: PageSitePartVisibility) {
  return {
    "data-page-header-hidden": value.showHeader === false || undefined,
    "data-page-footer-hidden": value.showFooter === false || undefined,
  };
}

/** One document change: retain existing placement/IDs, or insert a missing linked part. */
export function setPageSitePartVisibility(
  data: Data,
  part: WebsiteSitePart,
  show: boolean,
  makeId: () => string = () => crypto.randomUUID(),
): Data {
  const settings = data.root.props as PagePartSettings;
  if (settings?.partOnly) return data;
  const key = visibilityKey(part);
  const blocks = pageBlocks(data);
  const exists = blocks.some((block) => block.type === "SitePart" && block.props.part === part);
  if (settings?.[key] === show && (!show || exists)) return data;
  let content = data.content;
  if (show && !exists) {
    const usedIds = new Set(blocks.map((block) => block.props.id));
    const base = `SitePart-${makeId()}`;
    let id = base;
    for (let suffix = 2; usedIds.has(id); suffix++) id = `${base}-${suffix}`;
    const reference: ComponentData = {
      type: "SitePart",
      props: {
        id,
        name: `Global ${part}`,
        part,
        // setData inserts complete data rather than applying component defaults.
        style: {
          ...defaultBlockStyle({ id, name: `Global ${part}`, kind: "section" }),
          styleVersion: 2,
          padding: 0,
          background: "transparent",
        },
      },
    };
    content = part === "header" ? [reference, ...content] : [...content, reference];
  }
  return {
    ...data,
    root: { ...data.root, props: { ...data.root.props, [key]: show } },
    content,
  };
}
