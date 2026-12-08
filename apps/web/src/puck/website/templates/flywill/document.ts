import type { ComponentData, Data } from "@puckeditor/core";
import type { BlockStyle } from "@/components/editor/mock-data";
import { websiteConfig } from "../../config";
import {
  websiteStyle,
  defaultCarousel,
  defaultQuery,
  type WebsiteBlockType,
  type WebsiteRoot,
} from "../../model";
import { demoVideos } from "./data";
import { flywillAssets as a } from "./assets";

function b(
  type: WebsiteBlockType,
  id: string,
  name: string,
  style: Partial<BlockStyle> = {},
  props: Record<string, unknown> = {},
): ComponentData {
  return {
    type,
    props: {
      ...structuredClone(websiteConfig.components[type].defaultProps),
      id,
      name,
      style: websiteStyle(type, style),
      ...props,
    },
  };
}
const heading = (id: string, text: string, style: Partial<BlockStyle> = {}, level = "h2") =>
  b(
    "Heading",
    id,
    text.replaceAll("\n", " "),
    {
      align: "center",
      fontSize: 42,
      fluidText: true,
      minFontSize: level === "h1" ? 32 : 24,
      weight: "Semibold",
      lineHeight: 1.15,
      letterSpacing: -1.5,
      ...style,
    },
    { text, level },
  );
const text = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  b(
    "Text",
    id,
    id,
    {
      align: "center",
      fontSize: 14,
      color: "#6D788F",
      lineHeight: 1.5,
      ...style,
    },
    { text: value },
  );
const container = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => b("Container", id, name, { contentWidth: true, gap: 24, ...style }, { content });
const section = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
  anchor?: string,
) => b("Section", id, name, { gap: 20, ...style }, { content, anchor });
const button = (id: string, label: string, href: string) =>
  b("Button", id, label, {
    widthMode: "Hug",
    align: "center",
    padding: 12,
    paddingLeft: 24,
    paddingRight: 24,
    radius: 99,
    borderWidth: 1,
    borderColor: "#2370D5",
    color: "#2370D5",
    fontSize: 12,
    label,
    url: href,
  });
const cloud = (
  id: string,
  src: string,
  side: "left" | "right",
  width: number,
  position: Partial<BlockStyle>,
) =>
  b(
    "Image",
    id,
    id.replaceAll("-", " "),
    {
      widthMode: "Fixed",
      width,
      position: "absolute",
      [side]: "0px",
      zIndex: 1,
      fit: "Contain",
      animation: side === "left" ? "fade-left" : "fade-right",
      animationDuration: 900,
      ...position,
    },
    { src },
  );

type TemplateData = Data<Record<string, Record<string, unknown>>, Partial<WebsiteRoot>>;
export const flywillHeader: TemplateData = {
  root: { props: { title: "Global header", partOnly: true } },
  content: [
    container(
      "flywill-header",
      "Header bar",
      [
        b(
          "Logo",
          "header-logo",
          "Header logo",
          { widthMode: "Fixed", width: 114, alt: "Flywill AI" },
          { src: a.logo, href: "#home" },
        ),
        b("Menu", "header-menu", "Header navigation", {
          fontSize: 12,
          color: "#6B7E91",
        }),
        b("Button", "header-subscribe", "Header subscribe", {
          widthMode: "Hug",
          background: "#2370D5",
          color: "#FFFFFF",
          padding: 9,
          paddingLeft: 22,
          paddingRight: 22,
          radius: 99,
          fontSize: 12,
          label: "Subscribe →",
          url: "#subscribe",
        }),
      ],
      {
        direction: "Horizontal",
        gap: 22,
        padding: 7,
        paddingLeft: 14,
        background: "#FFFFFF",
        backgroundType: "solid",
        backgroundOpacity: 80,
        radius: 99,
        blur: 12,
        position: "sticky",
        top: "16px",
        zIndex: 40,
      },
    ),
  ],
};

export const flywillHero = section(
  "flywill-hero",
  "Flywill hero",
  [
    container(
      "hero-content",
      "Hero content",
      [
        heading(
          "hero-heading",
          "Stay ahead of AI in\n5 minutes a day",
          { color: "#FFFFFF", fontSize: 56, maxWidth: 660 },
          "h1",
        ),
        text(
          "hero-description",
          "The AI news that matters, the tools worth trying, and the trends worth watching. Free, straight to your inbox.",
          {
            color: "#FFFFFF",
            fontSize: 18,
            fluidText: true,
            minFontSize: 14,
            lineHeight: 1.4,
            maxWidth: 510,
          },
        ),
        b("SubscribeForm", "hero-form", "Hero subscribe form", {
          widthMode: "Fixed",
          width: 470,
          align: "center",
          marginTop: 16,
        }),
      ],
      {
        contentWidth: true,
        maxWidth: 700,
        align: "center",
        gap: 18,
        zIndex: 2,
      },
    ),
    cloud("hero-cloud-small", a.cloudSmall, "left", 115, {
      left: "14%",
      top: "19%",
    }),
    cloud("hero-cloud-left", a.cloudLeft, "left", 345, {
      left: "-35px",
      bottom: "35%",
    }),
    cloud("hero-cloud-right", a.cloudRight, "right", 300, {
      right: "-45px",
      top: "11%",
    }),
    cloud("hero-paper-plane", a.plane, "right", 315, {
      right: "12%",
      bottom: "12%",
      animationDelay: 200,
    }),
  ],
  {
    minHeight: 590,
    paddingTop: 165,
    paddingBottom: 220,
    paddingBottomMobile: 128,
    zIndex: 0,
    background: "#0082EA",
    backgroundType: "gradient",
    gradientTo: "#FFFFFF",
    gradientAngle: 180,
    marginTop: -72,
    clip: true,
  },
  "home",
);

export const flywillLatest = container(
  "flywill-latest",
  "Latest articles section",
  [
    section(
      "latest-title-group",
      "Latest articles heading",
      [
        heading("latest-heading", "Latest Articles"),
        text(
          "latest-description",
          "The stories shaping AI right now, short, sharp, and sorted so you can skim.",
        ),
      ],
      { gap: 12 },
    ),
    b(
      "Posts",
      "latest-posts",
      "Latest article collection",
      {},
      {
        query: { ...defaultQuery, count: 4 },
        layout: "lead-list",
        showMeta: true,
        cardRadius: 12,
      },
    ),
    button("latest-view-all", "View all articles →", "#featured"),
  ],
  { gap: 52 },
);
flywillLatest.props.anchor = "latest";

export const flywillFeatured = container(
  "flywill-featured",
  "Featured stories section",
  [
    section(
      "featured-title-group",
      "Featured stories heading",
      [
        heading("featured-heading", "Featured Stories", { fontSize: 36 }),
        text(
          "featured-description",
          "Hand-picked stories that go a little deeper than the headlines.",
          { fontSize: 12 },
        ),
      ],
      { gap: 12 },
    ),
    b(
      "Carousel",
      "featured-carousel",
      "Featured stories carousel",
      {},
      {
        source: "posts",
        query: { ...defaultQuery, source: "featured", count: 6 },
        settings: { ...defaultCarousel, layout: "center", gap: 24 },
      },
    ),
    button("featured-view-all", "View all articles →", "#latest"),
  ],
  { gap: 20 },
);
flywillFeatured.props.anchor = "featured";

export const flywillAcademy = container(
  "flywill-academy",
  "AI Academy section",
  [
    section(
      "academy-title-group",
      "AI Academy heading",
      [
        heading("academy-heading", "AI Academy", { fontSize: 36 }),
        text(
          "academy-description",
          "Short, practical guides that turn AI news into skills you can use today.",
          { fontSize: 12 },
        ),
      ],
      { gap: 12 },
    ),
    b(
      "Carousel",
      "academy-carousel",
      "AI Academy video carousel",
      {},
      {
        source: "videos",
        videos: demoVideos,
        settings: { ...defaultCarousel, layout: "equal", gap: 24 },
      },
    ),
  ],
  { gap: 20 },
);
flywillAcademy.props.anchor = "academy";

export const flywillCTA = section(
  "flywill-cta",
  "Subscription CTA",
  [
    container(
      "cta-content",
      "CTA content",
      [
        heading("cta-heading", "Your guide to understanding\nand using AI.", {
          fontSize: 36,
          letterSpacing: -1,
          maxWidth: 600,
        }),
        text(
          "cta-description",
          "Get clear AI updates, discover tools for your work, & build practical skills with Flywill.",
          {
            color: "#153650",
            fontSize: 15,
            fluidText: true,
            minFontSize: 13,
            maxWidth: 560,
          },
        ),
        b("SubscribeForm", "cta-form", "CTA subscribe form", {
          widthMode: "Fixed",
          width: 400,
          align: "center",
          marginTop: 8,
        }),
      ],
      {
        contentWidth: true,
        maxWidth: 700,
        align: "center",
        gap: 16,
        zIndex: 2,
      },
    ),
    cloud("cta-cloud-left-top", a.cloudSmall, "left", 85, {
      left: "-12px",
      top: "8%",
    }),
    cloud("cta-cloud-left-bottom", a.cloudLeft, "left", 250, {
      left: "-45px",
      bottom: "12%",
    }),
    cloud("cta-cloud-right-top", a.cloudRight, "right", 200, {
      right: "-20px",
      top: "3%",
    }),
    cloud("cta-cloud-right-bottom", a.cloudLeft, "right", 330, {
      right: "-55px",
      bottom: "7%",
    }),
    cloud("cta-cloud-small", a.cloudSmall, "left", 105, {
      left: "27%",
      bottom: "-2%",
    }),
  ],
  {
    background: "#DDF0FF",
    gradientTo: "#53A8ED",
    minHeight: 365,
    paddingTop: 85,
    paddingBottom: 75,
    clip: true,
  },
  "subscribe",
);

// Keep the standalone CTA preset, and compose its editable copy into the global footer.
const footerCTA = structuredClone(flywillCTA);
footerCTA.props.style = {
  ...footerCTA.props.style,
  background: "transparent",
  backgroundType: "solid",
};

const footerMenu = (id: string, title: string, items: { label: string; href: string }[]) =>
  section(
    id,
    title,
    [
      text(`${id}-title`, title, {
        align: "left",
        fontSize: 10,
        weight: "Bold",
        letterSpacing: 1,
        color: "#173953",
      }),
      b(
        "Menu",
        `${id}-links`,
        `${title} links`,
        { fontSize: 12, color: "#173953" },
        { layout: "vertical", items },
      ),
    ],
    { gap: 12 },
  );
export const flywillFooter: TemplateData = {
  root: { props: { title: "Global footer", partOnly: true } },
  content: [
    section(
      "footer-wrap",
      "Footer with subscription CTA",
      [
        footerCTA,
        container(
          "flywill-footer",
          "Footer card",
          [
            b(
              "Columns",
              "footer-columns",
              "Footer columns",
              { columns: 4, gap: 44 },
              {
                content: [
                  section(
                    "footer-brand",
                    "Footer brand",
                    [
                      b(
                        "Logo",
                        "footer-logo",
                        "Footer logo",
                        { widthMode: "Fixed", width: 155, alt: "Flywill AI" },
                        { src: a.logo, href: "#home" },
                      ),
                      text(
                        "footer-description",
                        "Get the AI news worth knowing, understand why it matters, and learn how to put it to work. Join curious minds, 5 minutes a day.",
                        {
                          align: "left",
                          color: "#173953",
                          fontSize: 11,
                          lineHeight: 1.5,
                        },
                      ),
                      text("footer-subscribe-label", "Subscribe for Newsletters", {
                        align: "left",
                        color: "#173953",
                        fontSize: 11,
                        weight: "Semibold",
                      }),
                      b(
                        "SubscribeForm",
                        "footer-form",
                        "Footer subscribe form",
                        {},
                        { compact: true },
                      ),
                    ],
                    { gap: 16 },
                  ),
                  footerMenu("footer-explore", "EXPLORE", [
                    { label: "Latest News", href: "#latest" },
                    { label: "Editor's Picks", href: "#featured" },
                    { label: "AI Academy", href: "#academy" },
                  ]),
                  footerMenu("footer-company", "COMPANY", [
                    { label: "About Us", href: "#home" },
                    { label: "Services", href: "#subscribe" },
                    { label: "Advertise", href: "#subscribe" },
                    { label: "Contact", href: "mailto:hello@example.com" },
                  ]),
                  footerMenu("footer-legal", "LEGAL", [
                    { label: "Privacy Policy", href: "#footer" },
                    { label: "Terms & Conditions", href: "#footer" },
                  ]),
                ],
              },
            ),
            b("SocialLinks", "footer-social", "Social links", {
              widthMode: "Hug",
              align: "right",
            }),
            section("footer-divider", "Footer divider", [], {
              heightMode: "Fixed",
              height: 1,
              background: "#C1D6E8",
              gap: 0,
            }),
            text("footer-copyright", "© 2026 Flywill AI. All rights reserved.", {
              fontSize: 10,
              align: "left",
              color: "#173953",
            }),
          ],
          {
            background: "#EDF7FF",
            backgroundOpacity: 91,
            radius: 16,
            padding: 34,
            gap: 22,
          },
        ),
      ],
      {
        background: "#FFFFFF",
        backgroundType: "gradient",
        gradientTo: "#45A4F0",
        gradientAngle: 180,
        backgroundOpacity: 100,
        gap: 36,
        paddingTop: 0,
        paddingBottom: 30,
      },
      "footer",
    ),
  ],
};

export const flywillWebsite: TemplateData = {
  root: {
    props: {
      title: "Flywill AI",
      contentWidth: 1120,
      gutter: 24,
      background: "#FFFFFF",
    },
  },
  content: [
    b("SitePart", "shared-header", "Global header", {}, { part: "header" }),
    flywillHero,
    section(
      "flywill-white-panel",
      "White content panel",
      [flywillLatest, flywillFeatured, flywillAcademy],
      {
        outerGutter: true,
        background: "#FFFFFF",
        radius: 22,
        position: "relative",
        marginTop: -192,
        marginTopMobile: -72,
        paddingTop: 90,
        paddingBottom: 100,
        gap: 140,
        zIndex: 2,
      },
    ),
    b(
      "SitePart",
      "shared-footer",
      "Global footer",
      { position: "relative", marginTop: -192, marginTopMobile: -72, zIndex: 1 },
      { part: "footer" },
    ),
  ],
};
export const blankWebsite: TemplateData = {
  root: {
    props: {
      title: "Blank page",
      contentWidth: 1120,
      gutter: 24,
      background: "#FFFFFF",
    },
  },
  content: [
    b("SitePart", "blank-header", "Global header", {}, { part: "header" }),
    section("blank-content", "Your content", [], {
      padding: 48,
      minHeight: 350,
    }),
    b("SitePart", "blank-footer", "Global footer", {}, { part: "footer" }),
  ],
};
export const flywillPresets = [
  { id: "hero", name: "Flywill hero", blocks: [flywillHero] },
  { id: "latest", name: "Latest articles", blocks: [flywillLatest] },
  { id: "featured", name: "Featured stories", blocks: [flywillFeatured] },
  { id: "academy", name: "AI Academy", blocks: [flywillAcademy] },
  { id: "cta", name: "Subscription CTA", blocks: [flywillCTA] },
  { id: "header", name: "Header layout (copy)", blocks: flywillHeader.content },
  { id: "footer", name: "Footer layout (copy)", blocks: flywillFooter.content },
];
