import type { ComponentData, Data } from "@puckeditor/core";
import type { Workspace } from "../../../../components/editor/workspace-model";
import { availablePath, clonePageData } from "../../../../components/editor/workspace-model.ts";
/** Add default pages once, preserving existing pages, URLs, edits and later deletions. */
export function upgradeAdvertiseWorkspace(
  source: Workspace,
  advertise: Data,
  sponsor: Data,
): Workspace {
  if (source.advertiseRevision === 1) return source;
  const next = structuredClone(source);
  for (const [id, name, data] of [
    ["advertise", "Advertise", advertise],
    ["sponsor", "Sponsor", sponsor],
  ] as const) {
    if (!next.pages.some((page) => page.id === id) && next.pages.length < 200)
      next.pages.push({
        id,
        name,
        path: availablePath(next.pages, `/${id}`),
        data: clonePageData(data, id),
      });
  }
  const visit = (items: ComponentData[]) => {
    for (const item of items) {
      if (
        item.type === "Menu" &&
        Array.isArray(item.props.items) &&
        next.pages.some((page) => page.id === "advertise")
      )
        item.props.items = item.props.items.map(
          (link: { label: string; href: string; pageId?: string }) =>
            /^advertise$/i.test(link.label) &&
            ["#footer", "#subscribe"].includes(link.href) &&
            (!link.pageId || link.pageId === "home")
              ? { ...link, pageId: "advertise", href: "" }
              : link,
        );
      if (Array.isArray(item.props.content)) visit(item.props.content);
    }
  };
  visit(next.parts.header.content);
  visit(next.parts.footer.content);
  next.advertiseRevision = 1;
  return next;
}
