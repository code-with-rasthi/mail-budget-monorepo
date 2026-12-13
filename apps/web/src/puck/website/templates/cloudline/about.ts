import type { ComponentData, Data } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { websiteStyle, type WebsiteBlockType, type WebsiteRoot } from "../../model";
import { cloudlineAssets as assets } from "./assets";

const block = (
  type: WebsiteBlockType,
  id: string,
  name: string,
  props: Record<string, unknown> = {},
  style: Partial<BlockStyle> = {},
): ComponentData => ({
  type,
  props: { id, name, style: websiteStyle(type, { ...style, styleVersion: 1 }), ...props },
});
const title = (id: string, text: string, level: "h1" | "h2", style: Partial<BlockStyle> = {}) =>
  block(
    "Heading",
    id,
    text,
    { text, level },
    {
      align: "center",
      fontSize: level === "h1" ? 44 : 34,
      minFontSize: level === "h1" ? 30 : 24,
      fluidText: true,
      weight: "Semibold",
      lineHeight: 1.2,
      letterSpacing: -1,
      ...style,
    },
  );
const text = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Text",
    id,
    id.replaceAll("-", " "),
    { text: value },
    { fontSize: 14, lineHeight: 1.6, color: "#6D788F", align: "center", ...style },
  );
const container = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Container", id, name, { content }, { contentWidth: true, gap: 24, ...style });
const cloud = (id: string, src: string, side: "left" | "right", style: Partial<BlockStyle>) =>
  block(
    "Image",
    id,
    "Decorative cloud",
    { src },
    {
      widthMode: "Fixed",
      width: 180,
      position: "absolute",
      [side]: "0px",
      zIndex: 1,
      fit: "Contain",
      alt: "",
      animation: side === "left" ? "fade-left" : "fade-right",
      animationDuration: 900,
      ...style,
    },
  );

export const cloudlineAboutHero = block(
  "Section",
  "about-hero",
  "About hero",
  {
    content: [
      container(
        "about-intro",
        "About introduction",
        [
          title("about-title", "About Your Publication", "h1", { color: "#FFFFFF" }),
          text("about-subtitle", "Our story, our purpose, and the people behind our publication.", {
            color: "#FFFFFF",
            maxWidth: 650,
          }),
        ],
        { gap: 12, zIndex: 2 },
      ),
      cloud("about-cloud-small", assets.cloudSmall, "left", {
        left: "16%",
        top: "30%",
        width: 100,
        hideMobile: true,
      }),
      cloud("about-cloud-left", assets.cloudLeft, "left", {
        left: "-55px",
        bottom: "64px",
        width: 260,
      }),
      cloud("about-cloud-right", assets.cloudRight, "right", {
        right: "-24px",
        top: "24%",
        width: 280,
      }),
    ],
  },
  {
    marginTop: -72,
    paddingTop: 150,
    paddingBottom: 120,
    paddingTopMobile: 130,
    paddingBottomMobile: 105,
    background: "#0082EA",
    backgroundType: "gradient",
    gradientTo: "#FFFFFF",
    gradientAngle: 180,
    position: "relative",
    clip: true,
  },
);

export const cloudlineStory = container(
  "about-story",
  "Our story",
  [
    title("about-story-heading", "Why we started Your Publication", "h2"),
    block(
      "Columns",
      "about-story-columns",
      "Story image and text",
      {
        content: [
          block(
            "Image",
            "about-story-image",
            "Story placeholder image",
            { src: assets.storyPlaceholder },
            { alt: "Story image placeholder", radius: 8 },
          ),
          text(
            "about-story-text",
            "This is placeholder copy for your publication’s story. Explain why you started, who you write for, and what readers can expect.\n\nReplace this paragraph with your own story and the ideas that make your publication special.",
            { align: "left", fontSize: 18, color: "#071C4D", lineHeight: 1.6 },
          ),
        ],
      },
      { columns: 2, columnsTablet: 2, columnsMobile: 1, gap: 32 },
    ),
  ],
  { gap: 40 },
);

const teamCard = (number: number) =>
  container(
    `team-member-${number}`,
    `Team member ${number}`,
    [
      block(
        "Image",
        `team-member-${number}-image`,
        `Member ${number} photo`,
        { src: assets.teamPlaceholder },
        { alt: `Team member ${number} photo placeholder`, radius: 8 },
      ),
      block(
        "Heading",
        `team-member-${number}-name`,
        `Member ${number} name`,
        { text: `Team member ${String(number).padStart(2, "0")}`, level: "h3" },
        { fontSize: 16, weight: "Semibold", align: "left", lineHeight: 1.3 },
      ),
      text(`team-member-${number}-role`, "Role / title", { fontSize: 12, align: "left" }),
    ],
    { contentWidth: false, gap: 8 },
  );

export const cloudlineTeam = container(
  "about-team",
  "Our team",
  [
    container(
      "about-team-intro",
      "Team introduction",
      [
        title("about-team-heading", "The people behind Your Publication", "h2"),
        text(
          "about-team-subtitle",
          "A small team bringing ideas, stories and useful perspectives to your inbox.",
        ),
      ],
      { contentWidth: false, gap: 10 },
    ),
    container("about-team-grid", "Team members grid", [1, 2, 3, 4].map(teamCard), {
      contentWidth: false,
      direction: "Grid",
      columns: 4,
      columnsTablet: 2,
      columnsMobile: 1,
      gap: 24,
    }),
  ],
  { gap: 32 },
);

export const cloudlineAbout: Data<Record<string, Record<string, unknown>>, Partial<WebsiteRoot>> = {
  root: {
    props: {
      title: "About Your Publication",
      background: "#FFFFFF",
      contentWidth: 1120,
      gutter: 24,
    },
  },
  content: [
    block("SitePart", "about-header", "Global header", { part: "header" }),
    cloudlineAboutHero,
    block(
      "Section",
      "about-white-panel",
      "About content panel",
      { content: [cloudlineStory, cloudlineTeam] },
      {
        background: "#FFFFFF",
        outerGutter: true,
        radius: 22,
        marginTop: -64,
        marginTopMobile: -40,
        position: "relative",
        zIndex: 2,
        paddingTop: 70,
        paddingBottom: 100,
        paddingTopMobile: 42,
        paddingBottomMobile: 64,
        gap: 100,
      },
    ),
    block(
      "SitePart",
      "about-footer",
      "Global footer",
      { part: "footer" },
      { marginTop: -120, marginTopMobile: -60, position: "relative", zIndex: 1 },
    ),
  ],
};
