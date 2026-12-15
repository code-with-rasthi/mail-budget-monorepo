import type { BlockStyle } from "../../../../components/editor/mock-data";
import { logoipsumAssets } from "./assets.ts";
import { container, heading, section, text } from "./blocks.ts";

const cards = [
  [
    "Curiosity First",
    "We believe asking better questions leads to more meaningful discoveries.",
    "landscape",
    logoipsumAssets.beliefConversationCards,
    "center center",
  ],
  [
    "People Before Metrics",
    "We write for people and the decisions they make every day.",
    "portrait",
    logoipsumAssets.beliefGlovedThumbsUp,
    "center center",
  ],
  [
    "Clarity Over Noise",
    "We choose the details that help readers see what matters.",
    "square",
    logoipsumAssets.beliefReadingGlasses,
    "center center",
  ],
  [
    "Ideas Worth Sharing",
    "We share perspectives that make good conversations possible.",
    "wide",
    logoipsumAssets.beliefModernAtrium,
    "right center",
  ],
] as const;

export const logoipsumBeliefImages: ReadonlyMap<
  string,
  Pick<BlockStyle, "backgroundImage" | "backgroundPosition">
> = new Map(
  cards.map(([, , placeholder, backgroundImage, backgroundPosition]) => [
    `/demo-content/articles/article-${placeholder}.svg`,
    { backgroundImage, backgroundPosition },
  ]),
);

export const logoipsumBeliefs = section(
  "logoipsum-about-beliefs",
  "What we believe in",
  [
    text("logoipsum-beliefs-label", "✱  What we believe in", {
      align: "center",
      color: "#742D2C",
      fontSize: 14,
      weight: "Medium",
    }),
    heading("logoipsum-beliefs-heading", "Good content. Clear purpose.", {
      align: "center",
      color: "#061B29",
      fontSize: 43,
      letterSpacing: -1.8,
      responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 31, letterSpacing: -1 } },
    }),
    text(
      "logoipsum-beliefs-intro",
      "Our values guide the stories we share and the connections we build.",
      { align: "center", color: "#33383A", fontSize: 14 },
    ),
    container(
      "logoipsum-beliefs-row",
      "Belief cards",
      cards.map(([title, description, , backgroundImage, backgroundPosition], index) => {
        const id = `logoipsum-belief-${index + 1}`;
        return container(
          id,
          `${title} card`,
          [
            container(
              `${id}-caption`,
              "Card caption",
              [
                text(`${id}-number`, String(index + 1).padStart(2, "0"), {
                  widthMode: "Hug",
                  color: "#FFFFFF",
                  fontSize: 50,
                  lineHeight: 1,
                  letterSpacing: -2,
                  responsive: { mobile: { fontSize: 38 } },
                }),
                container(
                  `${id}-copy`,
                  "Card text",
                  [
                    heading(`${id}-title`, title, {
                      color: "#FFFFFF",
                      weight: "Medium",
                      fontSize: 22,
                      letterSpacing: -0.5,
                      responsive: { mobile: { fontSize: 20 } },
                    }, "h3"),
                    text(`${id}-description`, description, {
                      color: "#F0F2F3",
                      fontSize: 14,
                      lineHeight: 1.4,
                    }),
                  ],
                  { gap: 7 },
                ),
              ],
              {
                cssClass: "logoipsum-belief-caption",
                direction: "Horizontal",
                alignItems: "end",
                backgroundType: "gradient",
                background: "#0A1423E8",
                gradientTo: "#0A142354",
                gradientAngle: 0,
                paddingTop: 38,
                paddingRight: 24,
                paddingBottom: 22,
                paddingLeft: 24,
                gap: 16,
                responsive: {
                  tablet: { direction: "Horizontal", paddingRight: 20, paddingLeft: 20 },
                  mobile: { paddingRight: 18, paddingLeft: 18, gap: 12 },
                },
              },
            ),
          ],
          {
            cssClass: "logoipsum-belief-card",
            verticalAlign: "bottom",
            clip: true,
            radius: 6,
            minHeight: 470,
            background: "#17212D",
            backgroundType: "image",
            backgroundImage,
            backgroundPosition,
            backgroundSize: "cover",
            responsive: {
              tablet: { minHeight: 290 },
              mobile: { minHeight: 244 },
            },
          },
        );
      }),
      {
        cssClass: "logoipsum-beliefs-row",
        direction: "Grid",
        columns: 2,
        columnsTablet: 2,
        columnsMobile: 1,
        gap: 18,
        marginTop: 28,
        responsive: { mobile: { gap: 14, marginTop: 14 } },
      },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    paddingBottom: 96,
    paddingLeft: 48,
    paddingRight: 48,
    gap: 12,
    responsive: {
      tablet: { paddingBottom: 72, paddingLeft: 32, paddingRight: 32 },
      mobile: { paddingBottom: 56, paddingLeft: 22, paddingRight: 22 },
    },
  },
);

export const logoipsumBeliefsCssLabel = "/* Logoipsum belief cards */";
export const logoipsumBeliefsCss = `${logoipsumBeliefsCssLabel}
@media (hover: hover) and (pointer: fine) {
  @container (min-width: 851px) {
    .logoipsum-beliefs-row > [data-direction] {
      display: flex !important;
      flex-direction: row !important;
    }

    .logoipsum-beliefs-row > [data-direction] > .logoipsum-belief-card {
      flex-basis: 0;
      flex-grow: 1;
      min-width: 0;
      transition: flex-grow 380ms ease;
    }

    .logoipsum-belief-card .logoipsum-belief-caption {
      /* Keep the caption at its expanded width as the card clips the reveal. */
      width: calc((min(100cqw, 1440px) - 150px) * 2.55 / 5.55) !important;
      max-width: none !important;
      opacity: 0 !important;
      transition: opacity 200ms ease;
    }

    .logoipsum-beliefs-row > [data-direction]:not(:has(> .logoipsum-belief-card:hover))
      > .logoipsum-belief-card:first-child,
    .logoipsum-beliefs-row > [data-direction] > .logoipsum-belief-card:hover {
      flex-grow: 2.55;
    }

    .logoipsum-beliefs-row > [data-direction]:not(:has(> .logoipsum-belief-card:hover))
      > .logoipsum-belief-card:first-child .logoipsum-belief-caption,
    .logoipsum-beliefs-row > [data-direction] > .logoipsum-belief-card:hover .logoipsum-belief-caption {
      opacity: 1 !important;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .logoipsum-beliefs-row .logoipsum-belief-card,
  .logoipsum-belief-card .logoipsum-belief-caption {
    transition: none !important;
  }
}`;
