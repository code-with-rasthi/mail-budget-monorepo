import { defaultArchive } from "../../archive.ts";
import { defaultQuery } from "../../model.ts";
import { logoipsumAssets } from "./assets.ts";
import { block, container, heading, pageRoot, section, sitePart, text, type TemplateDocument } from "./blocks.ts";

const newsletterHero = section(
  "logoipsum-newsletter-hero",
  "Newsletter hero",
  [
    container(
      "logoipsum-newsletter-hero-image",
      "City tower banner",
      [
        heading(
          "logoipsum-newsletter-title",
          "A world of ideas\nto explore.",
          {
            color: "#FFFFFF",
            fontSize: 65,
            lineHeight: 1.08,
            letterSpacing: -2.8,
            responsive: {
              tablet: { fontSize: 48, letterSpacing: -2 },
              mobile: { fontSize: 38, letterSpacing: -1.4 },
            },
          },
          "h1",
        ),
      ],
      {
        background: "#101F35",
        backgroundType: "image",
        backgroundImage: logoipsumAssets.newsletterHero,
        backgroundPosition: "center center",
        radius: 14,
        minHeight: 490,
        paddingTop: 92,
        paddingRight: 38,
        paddingBottom: 128,
        paddingLeft: 148,
        responsive: {
          tablet: { minHeight: 358, paddingTop: 68, paddingBottom: 98, paddingLeft: 56 },
          mobile: {
            minHeight: 245,
            paddingTop: 56,
            paddingBottom: 36,
            paddingLeft: 22,
            paddingRight: 22,
            backgroundOpacity: 65,
          },
        },
      },
    ),
    container(
      "logoipsum-newsletter-hero-inset",
      "Newsletter introduction",
      [
        text(
          "logoipsum-newsletter-intro",
          "Discover thoughtful stories, fresh perspectives, and meaningful ideas across the topics that matter most to you.",
          { color: "#5D687D", fontSize: 18, lineHeight: 1.38, responsive: { mobile: { fontSize: 16 } } },
        ),
      ],
      {
        widthMode: "Fixed",
        width: 480,
        position: "absolute",
        bottom: "0px",
        right: "0px",
        radiusTopLeft: 14,
        background: "#FFFFFF",
        padding: 40,
        responsive: {
          tablet: { width: 320, padding: 25 },
          mobile: { position: "relative", widthMode: "Fill", radiusTopLeft: 0, padding: 20 },
        },
      },
    ),
  ],
  { outerGutter: true, maxWidth: 1440, align: "center", gap: 0 },
);

const newsletterGrid = section(
  "logoipsum-newsletter-grid",
  "Article archive",
  [
    block(
      "Posts",
      "logoipsum-newsletter-posts",
      "Newsletter archive posts",
      {},
      {
        dataSource: "shared-demo",
        query: { ...defaultQuery, count: 24 },
        layout: "alternating",
        showMeta: true,
        cardRadius: 6,
        archive: {
          ...defaultArchive,
          showSearch: false,
          gap: 24,
        },
      },
    ),
  ],
  {
    maxWidth: 1440,
    align: "center",
    paddingTop: 44,
    paddingBottom: 72,
    paddingLeft: 48,
    paddingRight: 48,
    responsive: {
      tablet: { paddingTop: 36, paddingBottom: 56, paddingLeft: 32, paddingRight: 32 },
      mobile: { paddingTop: 12, paddingBottom: 40, paddingLeft: 22, paddingRight: 22 },
    },
  },
);

export const logoipsumNewsletterPage = {
  id: "newsletter",
  name: "Newsletter archive",
  path: "/newsletter",
  data: {
    root: { props: pageRoot("Newsletter archive") },
    content: [
      sitePart("header", "logoipsum-newsletter-header"),
      newsletterHero,
      newsletterGrid,
      sitePart("footer", "logoipsum-newsletter-footer"),
    ],
  } satisfies TemplateDocument,
};
