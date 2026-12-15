import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { logoipsumAssets as images } from "./assets.ts";
import { block, container, heading, pageRoot, section, sitePart, text, type TemplateDocument } from "./blocks.ts";

const ink = "#061B29";
const muted = "#5D687D";
const burgundy = "#742D2C";
const tint = "#F8F6F6";
const formClass = "logoipsum-sponsorship-form";

const sectionStyle = {
  align: "center",
  maxWidth: 1440,
  paddingTop: 72,
  paddingRight: 48,
  paddingBottom: 72,
  paddingLeft: 48,
  gap: 40,
  responsive: {
    tablet: { paddingTop: 52, paddingRight: 32, paddingBottom: 52, paddingLeft: 32, gap: 32 },
    mobile: { paddingTop: 42, paddingRight: 22, paddingBottom: 42, paddingLeft: 22, gap: 26 },
  },
} satisfies Partial<BlockStyle>;

const twoColumns = {
  direction: "Grid",
  columns: 2,
  columnsTablet: 2,
  columnsMobile: 1,
  alignItems: "stretch",
  gap: 26,
} satisfies Partial<BlockStyle>;

function sectionHeading(
  id: string,
  label: string,
  title: string,
  options: { center?: boolean; description?: string; maxWidth?: number } = {},
) {
  const align = options.center ? "center" : "left";
  const prefix = "logoipsum-advertise-" + id;
  return container(prefix + "-intro", label + " heading", [
    text(prefix + "-label", "✱  " + label, { align, color: burgundy, fontSize: 14, weight: "Medium" }),
    heading(prefix + "-heading", title, {
      align,
      color: ink,
      fontSize: 44,
      lineHeight: 1.13,
      letterSpacing: -1.6,
      maxWidth: options.maxWidth,
      responsive: {
        tablet: { fontSize: 36, letterSpacing: -1.25 },
        mobile: { fontSize: 31, letterSpacing: -0.9 },
      },
    }),
    ...(options.description
      ? [text(prefix + "-description", options.description, { align, color: muted, fontSize: 16 })]
      : []),
  ], { gap: 12 });
}

function photo(
  id: string,
  name: string,
  src: string,
  alt: string,
  height: [desktop: number, tablet: number, mobile: number],
) {
  return block("Image", "logoipsum-advertise-" + id, name, {
    alt,
    fit: "Cover",
    heightMode: "Fixed",
    height: height[0],
    radius: 6,
    responsive: { tablet: { height: height[1] }, mobile: { height: height[2] } },
  }, { src });
}

const hero = section("logoipsum-advertise-hero", "Advertise hero", [
  container("logoipsum-advertise-banner", "Handshake banner", [
    heading("logoipsum-advertise-title", "Connect\nwith minds\nthat matter.", {
      color: "#FFFFFF",
      fontSize: 65,
      lineHeight: 1.08,
      letterSpacing: -2.8,
      responsive: {
        tablet: { fontSize: 48, letterSpacing: -2 },
        mobile: { fontSize: 38, letterSpacing: -1.4 },
      },
    }, "h1"),
  ], {
    background: "#1E1E1E",
    backgroundType: "image",
    backgroundImage: images.advertiseHero,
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
        minHeight: 265,
        paddingTop: 56,
        paddingRight: 22,
        paddingBottom: 36,
        paddingLeft: 22,
        backgroundOpacity: 64,
      },
    },
  }),
  container("logoipsum-advertise-hero-inset", "Advertise introduction", [
    text("logoipsum-advertise-hero-copy",
      "Put your brand in front of curious readers through meaningful advertising experiences.",
      { color: muted, fontSize: 18, lineHeight: 1.38, responsive: { mobile: { fontSize: 16 } } },
    ),
  ], {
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
  }),
], { outerGutter: true, maxWidth: 1440, align: "center", gap: 0 });

const audienceStats = [
  { id: "subscribers", value: "50k+", name: "Newsletter subscribers", photo: images.readerWithPhone },
  { id: "visitors", value: "120k+", name: "Monthly website visitors" },
  { id: "open-rate", value: "45%", name: "Average open rate" },
  { id: "followers", value: "15k", name: "Social media followers" },
];

const audience = section("logoipsum-advertise-audience", "Our audience", [
  sectionHeading(
    "audience",
    "Our audience",
    "Connect with curious, forward-thinking readers who value quality content, fresh perspectives, and discovering brands that align with their interests.",
    { maxWidth: 1080 },
  ),
  container("logoipsum-advertise-audience-grid", "Audience metrics", audienceStats.map((stat, index) =>
    container("logoipsum-advertise-stat-" + stat.id, stat.name, [
      text("logoipsum-advertise-stat-" + stat.id + "-value", stat.value, {
        align: "center",
        color: stat.photo ? "#FFFFFF" : ink,
        fontSize: 48,
        lineHeight: 1.05,
        weight: "Semibold",
        responsive: { tablet: { fontSize: 42 }, mobile: { fontSize: 38 } },
      }),
      text("logoipsum-advertise-stat-" + stat.id + "-label", stat.name, {
        align: "center",
        color: stat.photo ? "#FFFFFF" : muted,
        fontSize: 15,
      }),
    ], {
      justifyContent: "center",
      minHeight: 260,
      marginTop: index % 2 === 1 ? 74 : 0,
      padding: 16,
      radius: 6,
      gap: 8,
      background: stat.photo ? "#061B29" : tint,
      ...(stat.photo ? { backgroundType: "image", backgroundImage: stat.photo, backgroundOpacity: 53 } : {}),
      responsive: { tablet: { minHeight: 195, marginTop: 0 }, mobile: { minHeight: 150 } },
    }),
  ), {
    direction: "Grid",
    columns: 4,
    columnsTablet: 2,
    columnsMobile: 1,
    alignItems: "start",
    gap: 20,
    responsive: { mobile: { gap: 14 } },
  }),
  text("logoipsum-advertise-sample-metrics", "Illustrative audience figures", { color: muted, fontSize: 13 }),
], sectionStyle);

function benefitCard(id: string, title: string, description: string, image: string, large = false) {
  const prefix = "logoipsum-advertise-" + id;
  return container(prefix, title, [
    container(prefix + "-caption", title + " caption", [
      heading(prefix + "-title", title, { fontSize: 26, color: "#FFFFFF", letterSpacing: -0.6 }, "h3"),
      text(prefix + "-copy", description, { fontSize: 15, color: "#FFFFFF", lineHeight: 1.4, maxWidth: 560 }),
    ], {
      backgroundType: "gradient",
      background: "#061B29F2",
      gradientTo: "#061B2933",
      gradientAngle: 0,
      paddingTop: 48,
      paddingRight: 26,
      paddingBottom: 26,
      paddingLeft: 26,
      gap: 7,
      responsive: {
        tablet: { paddingRight: 20, paddingBottom: 20, paddingLeft: 20 },
        mobile: { paddingTop: 36, paddingRight: 18, paddingBottom: 18, paddingLeft: 18 },
      },
    }),
  ], {
    background: "#061B29",
    backgroundType: "image",
    backgroundImage: image,
    backgroundPosition: "center center",
    justifyContent: "end",
    minHeight: large ? 480 : 230,
    radius: 6,
    clip: true,
    responsive: {
      tablet: { minHeight: large ? 400 : 191 },
      mobile: { minHeight: 230 },
    },
  });
}

const benefits = section("logoipsum-advertise-benefits", "Why advertise with us", [
  sectionHeading("benefits", "Why advertise with us", "Go beyond impressions.", {
    center: true,
    description: "Build meaningful audience connections through relevant, thoughtful advertising.",
  }),
  container("logoipsum-advertise-benefits-grid", "Advertising benefits", [
    benefitCard("engaged", "Engaged Audience",
      "Connect with curious readers who actively seek valuable content and fresh perspectives.",
      images.beliefConversationCards, true),
    container("logoipsum-advertise-benefits-stack", "Targeted and authentic advertising", [
      benefitCard("targeted", "Targeted Exposure",
        "Introduce your brand to readers whose interests align with your message.",
        images.glassOfficeTowers),
      benefitCard("authentic", "Authentic Integration",
        "Showcase your brand through placements that complement the stories our readers come for.",
        images.reader),
    ], { gap: 20, responsive: { mobile: { gap: 14 } } }),
  ], { ...twoColumns, gap: 20, responsive: { mobile: { gap: 14 } } }),
], sectionStyle);

const opportunities = [
  {
    id: "newsletter",
    title: "Newsletter Sponsorship",
    description: "Reach readers in their inbox with a placement that fits naturally into an issue.",
    image: images.coffee,
    alt: "A magazine and cup of coffee on a table",
    features: ["Featured brand placement", "Custom promotional message", "Curated placement in an issue", "Direct call to action"],
  },
  {
    id: "articles",
    title: "Sponsored Articles",
    description: "Tell your brand’s story through editorial-style content designed to inform and engage readers.",
    image: images.magazine,
    alt: "An open editorial magazine on a wooden table",
    features: ["Dedicated sponsored article", "Custom brand storytelling", "Website visibility", "Exposure to a relevant audience"],
  },
  {
    id: "website",
    title: "Website Advertising",
    description: "Showcase your brand through placements across the publication website.",
    image: images.aboutPortrait,
    alt: "A creative professional working at a laptop",
    features: ["Homepage placements", "Article page placements", "Visual brand promotion", "Flexible campaign duration"],
  },
];

const opportunitySection = section("logoipsum-advertise-opportunities", "Advertising opportunities", [
  sectionHeading("opportunities", "Advertising opportunities",
    "Explore advertising opportunities designed to help your brand connect, engage, and make a lasting impression.",
    { maxWidth: 960 }),
  ...opportunities.map((item, index) => {
    const prefix = "logoipsum-advertise-opportunity-" + item.id;
    return container(prefix, item.title, [
      photo("opportunity-" + item.id + "-photo", item.title + " photo", item.image, item.alt, [280, 240, 195]),
      container(prefix + "-info", item.title + " details", [
        text(prefix + "-number", "0" + (index + 1) + ".", {
          color: burgundy,
          fontSize: 56,
          lineHeight: 0.95,
          letterSpacing: -2,
          responsive: { tablet: { fontSize: 44 }, mobile: { fontSize: 37 } },
        }),
        container(prefix + "-main", item.title + " content", [
          container(prefix + "-heading", item.title + " heading", [
            heading(prefix + "-title", item.title,
              { fontSize: 29, color: ink, letterSpacing: -0.7, responsive: { mobile: { fontSize: 24 } } }, "h3"),
            text(prefix + "-copy", item.description, { fontSize: 16, color: muted }),
          ], { gap: 8 }),
          container(prefix + "-features", item.title + " features",
            item.features.map((feature, i) => text(prefix + "-feature-" + (i + 1), feature, { color: muted, fontSize: 14 })),
            { ...twoColumns, columnsMobile: 2, gap: 10 },
          ),
        ], {
          columnSpan: 3,
          justifyContent: "space-between",
          gap: 32,
          responsive: { tablet: { columnSpan: 3 }, mobile: { columnSpan: 3, gap: 18 } },
        }),
      ], {
        direction: "Grid",
        columns: 4,
        columnsTablet: 4,
        columnsMobile: 4,
        alignItems: "stretch",
        gap: 10,
      }),
    ], { ...twoColumns, responsive: { mobile: { gap: 18 } } });
  }),
], { ...sectionStyle, outerGutter: true, background: tint, radius: 10 });

const steps = [
  ["Get in Touch", "Tell us about your brand, objectives, and advertising needs."],
  ["Find the Right Fit", "Explore placements and formats that align with your audience and goals."],
  ["Launch Your Campaign", "Bring your campaign to life and connect with our readers."],
];

const process = section("logoipsum-advertise-process", "How it works", [
  sectionHeading("process", "How it works", "Great partnerships made simple.", {
    center: true,
    description: "We make collaboration simple from start to finish.",
  }),
  container("logoipsum-advertise-process-grid", "Partnership process", [
    photo("process-photo", "Partnership process photo", images.beliefGlovedThumbsUp,
      "A person giving a thumbs-up", [370, 340, 210]),
    container("logoipsum-advertise-steps", "Partnership steps", steps.map(([title, copy], index) => {
      const prefix = "logoipsum-advertise-step-" + (index + 1);
      return container(prefix, title, [
        container(prefix + "-copy", title + " details", [
          heading(prefix + "-title", title, { color: ink, fontSize: 25, letterSpacing: -0.5 }, "h3"),
          text(prefix + "-description", copy, { color: muted, fontSize: 15 }),
        ], { columnSpan: 3, gap: 6, responsive: { tablet: { columnSpan: 3 }, mobile: { columnSpan: 3 } } }),
        text(prefix + "-number", "0" + (index + 1) + ".", {
          color: ink,
          align: "right",
          fontSize: 34,
          lineHeight: 1.05,
          letterSpacing: -1,
          responsive: { mobile: { fontSize: 28 } },
        }),
      ], {
        direction: "Grid",
        columns: 4,
        columnsTablet: 4,
        columnsMobile: 4,
        gap: 12,
        borderTopWidth: 1,
        borderColor: "#DDE1E6",
        paddingTop: 23,
        paddingBottom: 23,
        responsive: { mobile: { paddingTop: 17, paddingBottom: 17 } },
      });
    }), { justifyContent: "space-between", gap: 0 }),
  ], { ...twoColumns, gap: 40, responsive: { tablet: { gap: 26 }, mobile: { gap: 22 } } }),
], sectionStyle);

const formFields: FormField[] = [
  { id: "name", type: "text", label: "Full name", placeholder: "Enter your full name", required: true, width: "half", options: [] },
  { id: "email", type: "email", label: "Work email", placeholder: "Enter your work email", required: true, width: "half", options: [] },
  { id: "company", type: "text", label: "Company name", placeholder: "Enter your company name", required: true, width: "half", options: [] },
  { id: "website", type: "url", label: "Company website", placeholder: "https://example.com", required: false, width: "half", options: [] },
  {
    id: "interest", type: "select", label: "Advertising interest", placeholder: "Select an advertising option",
    required: true, width: "half", options: [...opportunities.map((item) => item.title), "Not sure yet"],
  },
  {
    id: "budget", type: "select", label: "Estimated budget", placeholder: "Select your budget range",
    required: false, width: "half", options: ["Under $1,000", "$1,000–$5,000", "$5,000–$10,000", "$10,000 or more", "To be determined"],
  },
  { id: "message", type: "textarea", label: "Your message", placeholder: "Tell us about your campaign...", required: true, width: "full", options: [] },
];

const inquiry = section("logoipsum-advertise-inquiry", "Sponsorship inquiry", [
  sectionHeading("inquiry", "Request a sponsorship", "Your next great\npartnership starts\nhere.", {
    description: "Tell us a little about your brand and what you’re looking to achieve. We’ll explore what we can create together.",
    maxWidth: 460,
  }),
  block("Form", "logoipsum-advertise-form", "Sponsorship inquiry form", { cssClass: formClass }, {
    fields: formFields,
    layout: "two-column",
    submitLabel: "Submit Inquiry",
    theme: {
      ...defaultFormTheme,
      fieldColor: ink,
      placeholderColor: muted,
      labelColor: ink,
      borderColor: "#DDE1E6",
      focusColor: burgundy,
      buttonBackground: burgundy,
      buttonHover: "#542120",
      buttonRadius: 5,
      buttonPadding: 13,
      gap: 20,
    },
  }),
], {
  ...sectionStyle,
  ...twoColumns,
  background: tint,
  gap: 56,
  responsive: {
    tablet: { ...sectionStyle.responsive.tablet, gap: 32 },
    mobile: { ...sectionStyle.responsive.mobile, gap: 24 },
  },
});

export const logoipsumAdvertisePage = {
  id: "advertise",
  name: "Advertise",
  path: "/advertise",
  data: {
    root: {
      props: {
        ...pageRoot("Advertise"),
        customCss: "." + formClass + " form textarea[name] { min-height: clamp(140px, 15cqw, 204px); }",
      },
    },
    content: [
      sitePart("header", "logoipsum-advertise-header"),
      hero,
      audience,
      benefits,
      opportunitySection,
      process,
      inquiry,
      sitePart("footer", "logoipsum-advertise-footer"),
    ],
  } satisfies TemplateDocument,
};
