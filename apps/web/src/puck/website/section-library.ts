import type { ComponentData, Data } from "@puckeditor/core";
import { cloneWebsiteBlocks } from "./document-utils.ts";
import { marginTopOverlap } from "../shared/margin.ts";

export type SectionPreset = import("./templates/template-model").TemplateSection;
export type SectionTarget = { afterId: string } | { end: true } | { pageIndex: number };
export type SectionLocation = {
  id: string;
  name: string;
  zone: string;
  index: number;
  nextId?: string;
};

export function sectionLocations(data: Data): SectionLocation[] {
  const result: SectionLocation[] = [];
  function visit(items: ComponentData[], zone: string) {
    items.forEach((item, index) => {
      if (item.type === "Section" || item.type === "Container")
        result.push({
          id: item.props.id,
          name: item.props.name || item.type,
          zone,
          index,
          nextId: items[index + 1]?.props.id,
        });
      if (Array.isArray(item.props.content)) visit(item.props.content, `${item.props.id}:content`);
    });
  }
  visit(data.content, "root:default-zone");
  return result;
}

/** Remove placement-specific overlap from a reusable copy, preserving its content and styling. */
export function standaloneSections(blocks: ComponentData[]): ComponentData[] {
  return blocks.map((block) => {
    const copy = structuredClone(block);
    copy.props.style = { ...copy.props.style, marginTop: 0 };
    delete copy.props.style.marginTopMobile;
    return copy;
  });
}

/** Page sections belong between the shared header and footer. */
export function pageSectionIndex(content: ComponentData[], index: number) {
  const footer = content.findIndex((item) => item.type === "SitePart" && item.props.part === "footer");
  const end = footer < 0 ? content.length : footer;
  const header = content.findIndex((item) => item.type === "SitePart" && item.props.part === "header");
  return Math.max(header >= 0 && header < end ? header + 1 : 0, Math.min(index, end));
}

export function insertSections(
  data: Data,
  blocks: ComponentData[],
  target: SectionTarget,
  makeId?: () => string,
): {
  data: Data;
  selector: { zone: string; index: number };
  id: string;
} {
  if (!blocks.length || blocks.some((item) => !["Section", "Container"].includes(item.type)))
    throw new Error("Choose a section to add.");
  const location =
    "afterId" in target
      ? sectionLocations(data).find((item) => item.id === target.afterId)
      : undefined;
  if ("afterId" in target && !location)
    throw new Error("The insertion section is no longer available. Choose a new location.");
  if ("pageIndex" in target && !Number.isInteger(target.pageIndex))
    throw new Error("Choose a position on the page.");
  const destination = location
    ? { zone: location.zone, index: location.index + 1 }
    : {
        zone: "root:default-zone",
        index: pageSectionIndex(data.content, "pageIndex" in target ? target.pageIndex : data.content.length),
      };
  const copies = cloneWebsiteBlocks(standaloneSections(blocks), makeId);
  function update(items: ComponentData[], zone: string): ComponentData[] {
    if (zone === destination.zone) {
      let following = items[destination.index];
      // Panel/footer overlaps depend on adjacency. A newly inserted section must stay visible.
      if (
        zone === "root:default-zone" &&
        following &&
        ([
          "flywill-white-panel",
          "archive-white-panel",
          "about-white-panel",
          "services-white-panel",
          "advertise-white-panel",
        ].includes(following.props.id) ||
          (following.type === "SitePart" && following.props.part === "footer")) &&
        (marginTopOverlap(following.props.style ?? {}, "desktop") ||
          marginTopOverlap(following.props.style ?? {}, "phone"))
      ) {
        following = {
          ...following,
          props: {
            ...following.props,
            style: {
              ...following.props.style,
              marginTop: 0,
              marginTopMobile: 0,
            },
          },
        };
      }
      return [
        ...items.slice(0, destination.index),
        ...copies,
        ...(following ? [following, ...items.slice(destination.index + 1)] : []),
      ];
    }
    return items.map((item) =>
      Array.isArray(item.props.content)
        ? {
            ...item,
            props: {
              ...item.props,
              content: update(item.props.content, `${item.props.id}:content`),
            },
          }
        : item,
    );
  }
  return {
    data: { ...data, content: update(data.content, "root:default-zone") },
    selector: destination,
    id: copies[0].props.id,
  };
}
