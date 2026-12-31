import type { ComponentData, Config, Data, PuckAction } from "@puckeditor/core";

import { newsletterColumnSlots } from "../../content/columns.ts";
import { pageSectionIndex } from "../../puck/website/section-library.ts";

export const ROOT_ZONE = "root:default-zone";

/** After the selected block, or at the end of the page when nothing or the footer is selected. */
export function clickedWidgetPlace(content: ComponentData[], selected?: { zone: string; index: number } | null) {
  const block = selected?.zone === ROOT_ZONE ? content[selected.index] : undefined;
  if (selected && !(block?.type === "SitePart" && block.props.part === "footer"))
    return { zone: selected.zone, index: selected.index + 1 };
  return { zone: ROOT_ZONE, index: pageSectionIndex(content, content.length) };
}

export function planElementDrop(
  data: Data,
  config: Config,
  type: string,
  zone: string,
  index: number,
): Extract<PuckAction, { type: "insert" }> | null {
  const { nodes, zones } = layerIndex(data, config),
    content = zones.get(zone);
  if (
    !config.components[type] ||
    !content ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > content.length
  )
    return null;
  if (zone !== ROOT_ZONE) {
    const separator = zone.lastIndexOf(":"),
      parent = nodes.get(zone.slice(0, separator));
    const slot =
      parent &&
      layerSlots(config, parent.item).find(({ key }) => key === zone.slice(separator + 1));
    if (
      !slot ||
      (slot.field.allow && !slot.field.allow.includes(type)) ||
      slot.field.disallow?.includes(type)
    )
      return null;
  }
  return { type: "insert", componentType: type, destinationZone: zone, destinationIndex: index };
}

export type DropRect = { left: number; right: number; top: number; bottom: number };
// Block layout also reports flex-direction: row. Only flex rows actually lay out children on x.
export function canvasDropAxis(display: string, flexDirection: string) {
  if (display === "grid" || display === "inline-grid") return "grid";
  if ((display === "flex" || display === "inline-flex") && flexDirection.startsWith("row"))
    return "horizontal";
  return "vertical";
}

export function canvasHandlePosition(block: DropRect, viewport: DropRect, width: number, height: number) {
  if (block.bottom <= viewport.top || block.top >= viewport.bottom ||
      block.right <= viewport.left || block.left >= viewport.right) return null;
  const gap = 3;
  const above = block.top - height - gap >= viewport.top;
  // Prefer the gutter if there isn't room above the block, so text remains editable.
  const beside = !above && block.left - width - gap >= viewport.left;
  const x = beside ? block.left - width - gap : block.left;
  const y = above ? block.top - height - gap : block.top + gap;
  return {
    left: Math.max(viewport.left, Math.min(x, viewport.right - width)),
    top: Math.max(viewport.top + gap, Math.min(y, viewport.bottom - height - gap)),
  };
}

export function canvasInsertionIndex(
  rects: DropRect[],
  x: number,
  y: number,
  axis: "vertical" | "horizontal" | "grid",
) {
  if (axis === "grid") {
    for (let first = 0; first < rects.length;) {
      let end = first + 1;
      while (end < rects.length && Math.abs(rects[end].top - rects[first].top) < 8) end++;
      const bottom = Math.max(...rects.slice(first, end).map((rect) => rect.bottom));
      if (y <= bottom) {
        for (let index = first; index < end; index++)
          if (x < (rects[index].left + rects[index].right) / 2) return index;
        return end;
      }
      first = end;
    }
    return rects.length;
  }
  const index = rects.findIndex((rect) =>
    axis === "horizontal" ? x < (rect.left + rect.right) / 2 : y < (rect.top + rect.bottom) / 2,
  );
  return index < 0 ? rects.length : index;
}

// Use the same slot definitions and allowlists as Puck's canvas.
export function layerSlots(config: Config, item: ComponentData) {
  if (item.type === "Carousel" && item.props.source !== "custom") return [];
  const visible: readonly string[] | undefined = item.type === "BodyColumns" || item.type === "EmailColumns"
    ? newsletterColumnSlots(item.props) : undefined;
  return Object.entries(config.components[item.type]?.fields ?? {}).flatMap(([key, field]) =>
    field.type === "slot" && (!visible || visible.includes(key)) ? [{ key, field }] : [],
  );
}

export function layerIndex(data: Data, config: Config) {
  const nodes = new Map<string, { item: ComponentData; zone: string; index: number }>();
  const zones = new Map<string, ComponentData[]>([[ROOT_ZONE, data.content]]);
  const visit = (content: ComponentData[], zone: string) => {
    content.forEach((item, index) => {
      if (nodes.has(item.props.id)) return;
      nodes.set(item.props.id, { item, zone, index });
      for (const { key } of layerSlots(config, item)) {
        const children = Array.isArray(item.props[key]) ? item.props[key] : [];
        const childZone = `${item.props.id}:${key}`;
        zones.set(childZone, children);
        visit(children, childZone);
      }
    });
  };
  visit(data.content, ROOT_ZONE);
  return { nodes, zones };
}

// insertionIndex describes the gap BEFORE removing the source. Puck's reorder
// action instead takes the final index, so moving down must subtract one.
export function planLayerDrop(
  data: Data,
  config: Config,
  sourceId: string,
  destinationZone: string,
  insertionIndex: number,
): Extract<PuckAction, { type: "move" | "reorder" }> | null {
  const { nodes, zones } = layerIndex(data, config);
  const source = nodes.get(sourceId);
  const destination = zones.get(destinationZone);
  if (
    !source ||
    !destination ||
    !Number.isInteger(insertionIndex) ||
    insertionIndex < 0 ||
    insertionIndex > destination.length
  )
    return null;

  if (destinationZone !== ROOT_ZONE) {
    const separator = destinationZone.lastIndexOf(":");
    const parentId = destinationZone.slice(0, separator);
    const parent = nodes.get(parentId);
    const slot =
      parent &&
      layerSlots(config, parent.item).find(
        ({ key }) => key === destinationZone.slice(separator + 1),
      );
    if (!slot) return null;
    if (slot.field.allow && !slot.field.allow.includes(source.item.type)) return null;
    if (slot.field.disallow?.includes(source.item.type)) return null;
    // A node cannot be placed inside itself or any of its descendants.
    let ancestor = parentId;
    while (ancestor) {
      if (ancestor === sourceId) return null;
      const node = nodes.get(ancestor);
      if (!node || node.zone === ROOT_ZONE) break;
      ancestor = node.zone.slice(0, node.zone.lastIndexOf(":"));
    }
  }

  const destinationIndex =
    insertionIndex - (source.zone === destinationZone && source.index < insertionIndex ? 1 : 0);
  if (source.zone === destinationZone) {
    if (source.index === destinationIndex) return null;
    return { type: "reorder", sourceIndex: source.index, destinationIndex, destinationZone };
  }
  return {
    type: "move",
    sourceIndex: source.index,
    sourceZone: source.zone,
    destinationIndex,
    destinationZone,
  };
}
