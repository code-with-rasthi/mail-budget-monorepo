import { aeraAssets } from "../aera/assets.ts";
import { logoipsumAssets } from "../logoipsum/assets.ts";
import { copy, group, photo, section, splitTitle, title, twoColumns } from "./blocks.ts";

const audience = [
  ["120K+", "Newsletter Subscribers", aeraAssets.bridge, "Architectural lines of a modern bridge"],
  ["250K+", "Monthly Readers", aeraAssets.gallery, "Visitors in a gallery"],
  ["52%", "Average Open Rate", aeraAssets.advertiseAtrium, "Daylight inside a modern atrium"],
];

export const audienceSection = section("audience", "Audience and reach", [
  splitTitle("audience-title", "AUDIENCE\n& REACH"),
  group(
    "audience-cards",
    "Audience metrics",
    audience.map(([number, label, src, alt], index) => {
      const id = `audience-card-${index}`;
      const metric = group(
        `${id}-metric`,
        label,
        [
          title(`${id}-number`, number, { align: "center", fontSize: 56, minFontSize: 32 }, "h3"),
          copy(`${id}-label`, label, { align: "center", fontSize: 15 }),
        ],
        { gap: 6 },
      );
      const image = photo(`${id}-photo`, src, alt, { cssClass: "forma-metric-photo" });
      return group(id, label, index === 1 ? [image, metric] : [metric, image], {
        gap: 24,
        cssClass: "forma-metric",
        responsive: { mobile: { direction: "Grid", columns: 2, alignItems: "center", gap: 16 } },
      });
    }),
    {
      direction: "Grid",
      columns: 3,
      columnsTablet: 3,
      columnsMobile: 1,
      gap: 84,
      alignItems: "center",
      responsive: { tablet: { gap: 36 }, mobile: { gap: 24 } },
      cssClass: "forma-metrics",
    },
  ),
]);

const benefits = [
  {
    name: "Engaged audiences",
    image: aeraAssets.gallery,
    alt: "Gallery visitors",
    detail: "Reach readers who make time for original stories and return for a fresh perspective.",
  },
  {
    name: "Premium exposure",
    image: logoipsumAssets.beliefReadingGlasses,
    alt: "Reading glasses on a desk",
    detail: "Place your brand alongside the stories our readers choose to spend time with.",
  },
  {
    name: "Authentic connections",
    image: aeraAssets.sculpture,
    alt: "A sculptural still life",
    detail:
      "Build meaningful relationships through relevant messaging that resonates with our readers.",
  },
  {
    name: "Creative freedom",
    image: aeraAssets.oceanRoom,
    alt: "An interior overlooking the ocean",
    detail: "Work with our team to shape a format and a story that feel true to your brand.",
  },
];

export const benefitsSection = section("why-advertise", "Why advertise with us", [
  splitTitle("why-advertise-title", "WHY ADVERTISE\nWITH US"),
  ...benefits.map(({ name, image, alt, detail }, index) => {
    const id = `benefit-${index}`;
    const text = group(
      `${id}-copy`,
      `${name} copy`,
      [
        title(`${id}-title`, name.toUpperCase(), { fontSize: 56, minFontSize: 29 }, "h3"),
        copy(`${id}-detail`, detail, { maxWidth: 440 }),
      ],
      { gap: 12 },
    );
    const picture = photo(`${id}-image`, image, alt, {
      heightMode: "Fixed",
      height: 360,
      responsive: { tablet: { height: 270 }, mobile: { height: 235 } },
    });
    return group(id, name, index % 2 === 0 ? [text, picture] : [picture, text], {
      ...twoColumns,
      alignItems: "center",
      gap: 44,
      responsive: { tablet: { gap: 28 }, mobile: { gap: 15 } },
    });
  }),
]);
