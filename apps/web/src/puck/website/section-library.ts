import type { ComponentData, Data } from "@puckeditor/core";
import { cloneWebsiteBlocks } from "./document-utils.ts";
import { marginTopOverlap } from "../shared/margin.ts";

export const sectionCatalog = [
  {
    id: "advertise-hero",
    name: "Advertise hero",
    category: "Heroes",
    description: "A cloud-only banner linked to a sponsorship request.",
    preview: "/templates/cloudline/previews/advertise-hero.svg",
  },
  {
    id: "readers",
    name: "Our readers",
    category: "About",
    description: "Responsive background image with an editable inset text card.",
    preview: "/templates/cloudline/previews/readers.svg",
  },
  {
    id: "placements",
    name: "Ways to work with us",
    category: "Services",
    description: "An image beside four placement cards.",
    preview: "/templates/cloudline/previews/placements.svg",
  },
  {
    id: "advertise-steps",
    name: "Sponsorship steps",
    category: "Process",
    description: "Three horizontal sponsorship steps.",
    preview: "/templates/cloudline/previews/process.svg",
  },
  {
    id: "testimonials",
    name: "Partner testimonials",
    category: "Testimonials",
    description: "Editable partner quotes in a carousel.",
    preview: "/templates/cloudline/previews/testimonials.svg",
  },
  {
    id: "faq",
    name: "Sponsorship FAQs",
    category: "FAQ",
    description: "Editable question and answer rows.",
    preview: "/templates/cloudline/previews/faq.svg",
  },
  {
    id: "sponsor-cta",
    name: "Sponsorship CTA",
    category: "CTA",
    description: "A dark gradient invitation linked to Sponsor.",
    preview: "/templates/cloudline/previews/sponsor-cta.svg",
  },
  {
    id: "services-hero",
    name: "Services hero",
    category: "Heroes",
    description: "A cloud-only service introduction.",
    preview: "/templates/cloudline/previews/services-hero.svg",
  },
  {
    id: "services-cards",
    name: "What we do",
    category: "Services",
    description: "Four single-image service cards in an asymmetric grid.",
    preview: "/templates/cloudline/previews/services-cards.svg",
  },
  {
    id: "process",
    name: "How it works",
    category: "Process",
    description: "Editable horizontal or timeline steps.",
    preview: "/templates/cloudline/previews/process.svg",
  },
  {
    id: "why-us",
    name: "Why choose us",
    category: "Services",
    description: "A soft gradient and highlighted statement.",
    preview: "/templates/cloudline/previews/why-us.svg",
  },
  {
    id: "inquiry",
    name: "Service inquiry",
    category: "Forms",
    description: "An editable service request form.",
    preview: "/templates/cloudline/previews/inquiry.svg",
  },
  {
    id: "about-hero",
    name: "About hero",
    category: "Heroes",
    description: "A cloud-framed publication introduction.",
    preview: "/templates/cloudline/previews/about-hero.svg",
  },
  {
    id: "story",
    name: "Our story",
    category: "About",
    description: "An editable image and story in two columns.",
    preview: "/templates/cloudline/previews/story.svg",
  },
  {
    id: "team",
    name: "Our team",
    category: "Team",
    description: "Four editable member cards in a responsive grid.",
    preview: "/templates/cloudline/previews/team.svg",
  },
  {
    id: "hero",
    name: "Cloudline hero",
    category: "Heroes",
    description: "A blue-sky introduction with an email signup.",
    preview: "/templates/cloudline/previews/hero.webp",
  },
  {
    id: "latest",
    name: "Latest articles",
    category: "Articles",
    description: "One lead story with three compact article cards.",
    preview: "/templates/cloudline/previews/latest-articles.webp",
  },
  {
    id: "featured",
    name: "Featured stories",
    category: "Articles",
    description: "A carousel with a prominent center story.",
    preview: "/templates/cloudline/previews/featured-stories.webp",
  },
  {
    id: "academy",
    name: "AI Academy",
    category: "Video",
    description: "A three-card YouTube video carousel.",
    preview: "/templates/cloudline/previews/ai-academy.webp",
  },
  {
    id: "cta",
    name: "Subscription CTA",
    category: "CTA",
    description: "A cloud-framed invitation to subscribe.",
    preview: "/templates/cloudline/previews/subscription-cta.svg",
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
