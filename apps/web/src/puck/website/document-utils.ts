import type { ComponentData } from "@puckeditor/core";
// Only slot components have IDs rewritten; content, source data, and query IDs stay intact.
export function cloneWebsiteBlocks(
  blocks: ComponentData[],
  makeId: () => string = () => crypto.randomUUID(),
): ComponentData[] {
  return blocks.map((block) => {
    const copy = structuredClone(block);
    copy.props.id = `${copy.type}-${makeId()}`;
    if (copy.props.anchor) copy.props.anchor = `${copy.props.anchor}-${makeId()}`;
    if (Array.isArray(copy.props.content))
      copy.props.content = cloneWebsiteBlocks(copy.props.content, makeId);
    return copy;
  });
}
