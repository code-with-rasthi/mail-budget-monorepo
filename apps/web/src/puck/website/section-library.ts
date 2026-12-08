import type { ComponentData, Data } from "@puckeditor/core";
import { cloneWebsiteBlocks } from "./document-utils.ts";
import { marginTopOverlap } from "../shared/margin.ts";

export const sectionCatalog = [
  {
    id: "hero",
    name: "Flywill hero",
    category: "Heroes",
    description: "A blue-sky introduction with an email signup.",
    preview: "/templates/flywill/previews/hero.webp",
  },
  {
    id: "latest",
    name: "Latest articles",
    category: "Articles",
    description: "One lead story with three compact article cards.",
    preview: "/templates/flywill/previews/latest-articles.webp",
  },
  {
    id: "featured",
    name: "Featured stories",
    category: "Articles",
    description: "A carousel with a prominent center story.",
    preview: "/templates/flywill/previews/featured-stories.webp",
  },
  {
    id: "academy",
    name: "AI Academy",
    category: "Video",
    description: "A three-card YouTube video carousel.",
    preview: "/templates/flywill/previews/ai-academy.webp",
  },
  {
    id: "cta",
    name: "Subscription CTA",
    category: "CTA",
    description: "A cloud-framed invitation to subscribe.",
    preview: "/templates/flywill/previews/subscription-cta.webp",
  },
] as const;
export type SectionPreset = (typeof sectionCatalog)[number];
export type SectionTarget = { afterId: string } | { end: true };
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
  const footer = data.content.findIndex(
    (item) => item.type === "SitePart" && item.props.part === "footer",
  );
  const destination = location
    ? { zone: location.zone, index: location.index + 1 }
    : {
        zone: "root:default-zone",
        index: footer < 0 ? data.content.length : footer,
      };
  const copies = cloneWebsiteBlocks(standaloneSections(blocks), makeId);
  function update(items: ComponentData[], zone: string): ComponentData[] {
    if (zone === destination.zone) {
      let following = items[destination.index];
      // These two Flywill overlaps depend on adjacency. A newly inserted section must stay visible.
      if (
        zone === "root:default-zone" &&
        following &&
        (following.props.id === "flywill-white-panel" ||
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
