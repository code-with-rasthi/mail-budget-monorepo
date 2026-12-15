import type { BlockStyle } from "../../../../components/editor/mock-data";
import { logoipsumAssets } from "./assets.ts";
import { block, container, heading, section, text } from "./blocks.ts";

const aboutHero = section(
  "logoipsum-about-hero",
  "About hero",
  [
    container(
      "logoipsum-about-hero-photo",
      "City window hero image",
      [
        heading(
          "logoipsum-about-heading",
          "For minds that\nnever stop\nexploring.",
          {
            color: "#FFFFFF",
            fontSize: 65,
            lineHeight: 1.08,
            letterSpacing: -2.8,
            responsive: {
              tablet: { fontSize: 50, letterSpacing: -2 },
              mobile: { fontSize: 42, letterSpacing: -1.5 },
            },
          },
          "h1",
        ),
      ],
      {
        background: "#0D1522",
        backgroundType: "image",
        backgroundImage: logoipsumAssets.aboutHero,
        backgroundPosition: "center center",
        radius: 14,
        minHeight: 486,
        paddingTop: 88,
        paddingRight: 36,
        paddingBottom: 150,
        paddingLeft: 148,
        responsive: {
          tablet: { minHeight: 418, paddingTop: 64, paddingLeft: 56 },
          mobile: {
            minHeight: 340,
            paddingTop: 58,
            paddingBottom: 48,
            paddingLeft: 24,
            paddingRight: 24,
            backgroundOpacity: 72,
            backgroundPosition: "center center",
          },
        },
      },
    ),
    container(
      "logoipsum-about-hero-inset",
      "About introduction",
      [
        text(
          "logoipsum-about-hero-intro",
          "We are a space for thoughtful stories, fresh perspectives, and meaningful ideas. Here, curiosity brings us together and every story offers something new to discover.",
          { color: "#5D687D", fontSize: 18, lineHeight: 1.38, responsive: { mobile: { fontSize: 16 } } },
        ),
      ],
      {
        widthMode: "Fixed",
        width: 480,
        background: "#FFFFFF",
        position: "absolute",
        bottom: "0px",
        right: "0px",
        radiusTopLeft: 14,
        padding: 40,
        responsive: {
          tablet: { width: 350, padding: 28 },
          mobile: { position: "relative", widthMode: "Fill", radiusTopLeft: 0, padding: 20 },
        },
      },
    ),
  ],
  { align: "center", outerGutter: true, maxWidth: 1440, gap: 0 },
);

function valueCard(id: string, title: string, description: string, style: Partial<BlockStyle> = {}) {
  return container(
    `logoipsum-about-${id}`,
    title,
    [
      heading(
        `logoipsum-about-${id}-title`,
        title,
        { color: "#061B29", fontSize: 22, maxWidth: 178, letterSpacing: -0.45, weight: "Medium" },
        "h3",
      ),
      text(`logoipsum-about-${id}-description`, description, {
        color: "#3D4144",
        fontSize: 14,
        lineHeight: 1.4,
      }),
    ],
    { justifyContent: "space-between", gap: 18, minHeight: 174, ...style },
  );
}

const aboutValues = section(
  "logoipsum-about-values",
  "About values",
  [
    text("logoipsum-about-label", "✱  About", {
      color: "#742D2C",
      fontSize: 15,
      weight: "Medium",
    }),
    heading(
      "logoipsum-about-values-heading",
      "Through creativity, expertise, and collaboration, we turn shared ideas into meaningful experiences.",
      {
        fontSize: 44,
        maxWidth: 1050,
        lineHeight: 1.14,
        color: "#061B29",
        responsive: {
          tablet: { fontSize: 36 },
          mobile: { fontSize: 30, letterSpacing: -1 },
        },
      },
    ),
    container(
      "logoipsum-about-values-grid",
      "About values grid",
      [
        container(
          "logoipsum-about-portrait-frame",
          "Values photo",
          [
            block(
              "Image",
              "logoipsum-about-portrait",
              "Creative professional at a laptop",
              {
                position: "absolute",
                top: "0px",
                left: "0px",
                heightMode: "Fill",
                fit: "Cover",
                alt: "A smiling creative professional working on a laptop",
              },
              { src: logoipsumAssets.aboutPortrait },
            ),
          ],
          {
            columnSpan: 2,
            minHeight: 436,
            radius: 4,
            clip: true,
            responsive: { tablet: { columnSpan: 2, minHeight: 340 }, mobile: { columnSpan: 1, minHeight: 258 } },
          },
        ),
        container(
          "logoipsum-about-core-values",
          "People and quality values",
          [
            valueCard("people", "People-first approach", "Putting people at the center."),
            valueCard("quality", "Commitment to quality", "Delivering excellence in every detail."),
          ],
          {
            direction: "Grid",
            columns: 1,
            columnsTablet: 1,
            columnsMobile: 1,
            alignItems: "stretch",
            justifyItems: "stretch",
            background: "#F8F6F6",
            radius: 4,
            padding: 22,
            gap: 34,
            responsive: { mobile: { gap: 26, padding: 18 } },
          },
        ),
        valueCard(
          "collaboration",
          "Meaningful collaboration",
          "Creating better outcomes through teamwork.",
          {
            background: "#F8F6F6",
            radius: 4,
            padding: 22,
            responsive: { mobile: { padding: 18 } },
          },
        ),
      ],
      {
        direction: "Grid",
        columns: 4,
        columnsTablet: 2,
        columnsMobile: 1,
        alignItems: "stretch",
        justifyItems: "stretch",
        gap: 22,
        marginTop: 38,
        responsive: { tablet: { marginTop: 24 }, mobile: { gap: 16, marginTop: 14 } },
      },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    paddingTop: 56,
    paddingBottom: 94,
    paddingLeft: 48,
    paddingRight: 48,
    gap: 14,
    responsive: {
      tablet: { paddingLeft: 32, paddingRight: 32, paddingBottom: 64 },
      mobile: { paddingTop: 30, paddingLeft: 22, paddingRight: 22, paddingBottom: 50 },
    },
  },
);

export const logoipsumAboutSections = [aboutHero, aboutValues];
