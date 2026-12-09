import type { ComponentData, Data } from "@puckeditor/core";
import type { MockLayer } from "@/components/editor/mock-data";
import { WEBSITE_BLOCKS, websiteStyle, type WebsiteBlockType, type WebsiteProps } from "./config";

export type WebsiteData = Data<WebsiteProps>;

export const starterWebsite: WebsiteData = {
  root: { props: { title: "Home page" } },
  content: [
    {
      type: "Section",
      props: {
        id: "hero",
        name: "Hero Section",
        style: websiteStyle("Section", {
          padding: 42,
          gap: 20,
          background: "#F5F7FB",
        }),
        content: [
          {
            type: "Text",
            props: {
              id: "eyebrow",
              name: "Publication name",
              text: "THE BUDGETLY LETTER",
              style: websiteStyle("Text", {
                fontSize: 11,
                letterSpacing: 2,
                color: "#E56B4C",
                weight: "Semibold",
                background: "#F5F7FB",
              }),
            },
          },
          {
            type: "Heading",
            props: {
              id: "hero-heading",
              name: "Hero heading",
              text: "Good ideas. A little closer.",
              level: "h1",
              style: websiteStyle("Heading", {
                fontSize: 42,
                weight: "Semibold",
                lineHeight: 1.15,
                letterSpacing: -1.4,
                background: "#F5F7FB",
              }),
            },
          },
          {
            type: "Text",
            props: {
              id: "hero-description",
              name: "Hero description",
              text: "A thoughtful read for curious people. Discover fresh perspectives and stories worth spending time with.",
              style: websiteStyle("Text", {
                fontSize: 16,
                lineHeight: 1.7,
                color: "#748096",
                background: "#F5F7FB",
              }),
            },
          },
          {
            type: "Button",
            props: {
              id: "hero-button",
              name: "Hero button",
              style: websiteStyle("Button", {
                widthMode: "Hug",
                padding: 13,
                fontSize: 13,
                weight: "Medium",
                color: "#FFFFFF",
                background: "#FF704B",
                radius: 7,
                label: "Discover the latest →",
                url: "#latest",
              }),
            },
          },
        ],
      },
    },
    {
      type: "Section",
      props: {
        id: "latest",
        name: "Latest stories",
        style: websiteStyle("Section", { padding: 36, gap: 22 }),
        content: [
          {
            type: "Heading",
            props: {
              id: "latest-heading",
              name: "Latest heading",
              text: "Something worth your time",
              level: "h2",
              style: websiteStyle("Heading", {
                fontSize: 25,
                weight: "Semibold",
                lineHeight: 1.25,
                letterSpacing: -0.6,
              }),
            },
          },
          {
            type: "Columns",
            props: {
              id: "story-columns",
              name: "Story columns",
              style: websiteStyle("Columns", {
                padding: 0,
                columns: 2,
                gap: 24,
              }),
              content: [
                {
                  type: "Image",
                  props: {
                    id: "story-image",
                    name: "Story image",
                    src: "/editor/landscape.svg",
                    style: websiteStyle("Image", {
                      heightMode: "Fixed",
                      height: 190,
                      radius: 10,
                      alt: "Illustrated sun rising over a quiet green landscape",
                    }),
                  },
                },
                {
                  type: "Section",
                  props: {
                    id: "story-copy",
                    name: "Story details",
                    style: websiteStyle("Section", { padding: 0, gap: 12 }),
                    content: [
                      {
                        type: "Heading",
                        props: {
                          id: "story-heading",
                          name: "Story heading",
                          text: "Make room for a different perspective",
                          level: "h3",
                          style: websiteStyle("Heading", {
                            fontSize: 21,
                            weight: "Medium",
                            lineHeight: 1.3,
                          }),
                        },
                      },
                      {
                        type: "Text",
                        props: {
                          id: "story-text",
                          name: "Story text",
                          text: "The best discoveries often start with a little curiosity. Here is a space to share yours.",
                          style: websiteStyle("Text", {
                            fontSize: 14,
                            color: "#748096",
                            lineHeight: 1.7,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
  ],
};

export { cloudlineWebsite as initialWebsite } from "./templates/cloudline/document";

export function isContainer(type: string) {
  return ["Section", "Container", "Columns", "Carousel", "Slide"].includes(type);
}

// Derived presentation only: Puck owns IDs, slot contents, ordering, and selection.
export function documentLayers(content: ComponentData[]): MockLayer[] {
  return content.map((item) => ({
    id: item.props.id,
    name: item.props.name || item.type,
    kind: WEBSITE_BLOCKS.find((block) => block.type === item.type)?.kind ?? "section",
    ...(isContainer(item.type) ? { children: documentLayers(item.props.content ?? []) } : {}),
  }));
}

export function slotContent(
  data: WebsiteData,
  zone: string,
  getItemById: (id: string) => ComponentData | undefined,
): ComponentData[] {
  if (zone === "root:default-zone") return data.content;
  const separator = zone.indexOf(":");
  const parent = getItemById(zone.slice(0, separator));
  return parent?.props[zone.slice(separator + 1)] ?? [];
}

export function blockTypeForText(preset: string): WebsiteBlockType {
  return preset === "text-paragraph" ? "Text" : "Heading";
}
