import type { ComponentData } from "@puckeditor/core";
// Only slot components have IDs rewritten; content, source data, and query IDs stay intact.
export function cloneWebsiteBlocks(
  blocks: ComponentData[],
  makeId: () => string = () => crypto.randomUUID(),
): ComponentData[] {
  const anchors = new Map<string, string>();
  const copies = structuredClone(blocks);
  function copyIds(items: ComponentData[]) {
    for (const { type, props } of items) {
      const oldId = props.id;
      props.id = `${type}-${makeId()}`;
      anchors.set(oldId, props.id);
      if (typeof props.anchor === "string" && props.anchor) {
        const anchor = props.anchor;
        props.anchor = `${anchor}-${makeId()}`;
        anchors.set(anchor, props.anchor);
      }
      if (Array.isArray(props.content)) copyIds(props.content);
    }
  }
  function retargetLinks(value: unknown, pageBound = false) {
    if (Array.isArray(value)) {
      for (const item of value) retargetLinks(item, pageBound);
    } else if (value && typeof value === "object") {
      const fields = value as Record<string, unknown>;
      const hasPage = pageBound || typeof fields.pageId === "string" && !!fields.pageId;
      for (const [key, field] of Object.entries(fields)) {
        if (!hasPage && (key === "href" || key === "url") && typeof field === "string" && field.startsWith("#")) {
          const anchor = anchors.get(field.slice(1));
          if (anchor) fields[key] = `#${anchor}`;
        } else {
          retargetLinks(field, key === "style" && hasPage);
        }
      }
    }
  }
  copyIds(copies);
  retargetLinks(copies);
  return copies;
}
