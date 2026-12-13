import type { ComponentData, Data } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import {
  websiteStyle,
  defaultCarousel,
  type WebsiteBlockType,
  type WebsiteRoot,
} from "../../model";
import { defaultProcess, defaultFormTheme, type FormField } from "../../builder-model";
import { defaultTestimonialTheme, sampleTestimonials } from "../../testimonials-model";
import { cloudlineAboutHero } from "./about";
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
const heading = (id: string, text: string, style: Partial<BlockStyle> = {}, level = "h2") =>
  block(
    "Heading",
    id,
    text,
    { text, level },
    {
      align: "center",
      fontSize: 34,
      minFontSize: 24,
      fluidText: true,
      weight: "Semibold",
      lineHeight: 1.2,
      letterSpacing: -1,
      ...style,
    },
  );
const text = (id: string, copy: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Text",
    id,
    id.replaceAll("-", " "),
    { text: copy },
    { align: "center", fontSize: 14, lineHeight: 1.6, color: "#71819A", ...style },
  );
const container = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Container", id, name, { content }, { contentWidth: true, gap: 24, ...style });
const section = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Section", id, name, { content }, { paddingTop: 60, paddingBottom: 60, ...style });
const sponsorButton = (id: string, label: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Button",
    id,
    label === "↗" ? "Open sponsorship request" : label,
    { pageId: "sponsor", newTab: true },
    {
      widthMode: "Hug",
      label,
      url: "/sponsor",
      background: "#2370D5",
      color: "#FFFFFF",
      padding: 14,
      radius: 99,
      fontSize: 13,
      weight: "Medium",
      align: "center",
      ...style,
    },
  );

export const cloudlineAdvertiseHero = structuredClone(cloudlineAboutHero);
function prepareHero(items: ComponentData[]) {
  for (const item of items) {
    item.props.id = String(item.props.id).replace(/^about-/, "advertise-");
    item.props.name = String(item.props.name).replace(/^About/, "Advertise");
    if (item.props.id === "advertise-cloud-small")
      Object.assign(item.props.style, { left: "8%", top: "24%", width: 88 });
    if (item.props.id === "advertise-cloud-right")
      Object.assign(item.props.style, { top: "15%", width: 220 });
    if (item.type === "Heading") {
      item.props.text = "Advertise with Your Publication";
      item.props.name = "Advertise title";
    }
    if (item.type === "Text")
      item.props.text = "Reach curious readers through a publication they choose to open.";
    if (Array.isArray(item.props.content)) prepareHero(item.props.content);
  }
}
prepareHero([cloudlineAdvertiseHero]);
cloudlineAdvertiseHero.props.name = "Advertise hero";
cloudlineAdvertiseHero.props.content[0].props.content.push(
  sponsorButton("advertise-continue", "Continue"),
);

export const cloudlineReaders = section(
  "advertise-readers",
  "Our readers",
  [
    container(
      "readers-content",
      "Readers content",
      [
        heading("readers-title", "Our readers"),
        container(
          "readers-panel",
          "Readers background panel",
          [
            container(
              "readers-card",
              "Readers text card",
              [
                text(
                  "readers-description",
                  "Your Publication is written for founders, developers, designers, marketers and curious professionals who want to stay current on AI without spending an hour doing it.",
                  { align: "left", fontSize: 17, color: "#102B50", lineHeight: 1.45 },
                ),
                text(
                  "readers-audience",
                  "Founders · Developers · Designers · Marketers · Creators",
                  { align: "left", fontSize: 10, marginTop: 36 },
                ),
              ],
              {
                contentWidth: false,
                widthMode: "Fixed",
                width: 340,
                minHeight: 270,
                padding: 24,
                background: "#FFFFFF",
                radius: 8,
                align: "left",
                widthModeMobile: "Fill",
                minHeightMobile: 230,
                gap: 16,
              },
            ),
          ],
          {
            contentWidth: false,
            minHeight: 350,
            minHeightMobile: 550,
            padding: 16,
            radius: 12,
            background: "#E5F3FF",
            backgroundType: "image",
            backgroundImage: "/editor/landscape.svg",
            backgroundMobileMode: "custom",
            backgroundImageMobile: "/templates/cloudline/about/team-placeholder.svg",
            backgroundSize: "cover",
            backgroundPosition: "right center",
            backgroundPositionMobile: "center top",
            contentAlign: "left",
            contentAlignMobile: "stretch",
            verticalAlign: "middle",
            verticalAlignMobile: "bottom",
          },
        ),
      ],
      { gap: 34 },
    ),
  ],
  { paddingBottom: 45 },
);

const placements = [
  {
    title: "Primary sponsor",
    icon: "◉",
    copy: "Introduce your product with a featured placement in an upcoming issue.",
  },
  {
    title: "Classified or mention",
    icon: "✦",
    copy: "Share a concise message with a link readers can explore.",
  },
  {
    title: "Tool spotlight",
    icon: "▦",
    copy: "Show how your tool helps readers solve a practical problem.",
  },
  {
    title: "Custom partnership",
    icon: "↗",
    copy: "Discuss a collaboration designed around your goals and our audience.",
  },
];
export const cloudlinePartnerships = section("advertise-placements", "Ways to work with us", [
  container(
    "placements-content",
    "Partnership content",
    [
      heading("placements-title", "Ways to work with us"),
      text("placements-intro", "Simple formats that fit naturally into the issue."),
      container(
        "placements-layout",
        "Partnership image and cards",
        [
          container("placements-image", "Partnership image placeholder", [], {
            contentWidth: false,
            backgroundType: "image",
            backgroundImage: "/editor/landscape.svg",
            background: "#BBDFFA",
            minHeight: 420,
            minHeightMobile: 240,
            radius: 10,
          }),
          container(
            "placements-cards",
            "Placement cards",
            placements.map((item, index) =>
              container(
                `placement-${index + 1}`,
                item.title,
                [
                  text(`placement-${index + 1}-icon`, item.icon, {
                    fontSize: 20,
                    widthMode: "Fixed",
                    width: 38,
                    heightMode: "Fixed",
                    height: 38,
                    background: "#FFFFFF",
                    radius: 99,
                    color: "#2370D5",
                    align: "center",
                    verticalAlign: "middle",
                  }),
                  heading(
                    `placement-${index + 1}-title`,
                    item.title,
                    { fontSize: 17, fluidText: false, letterSpacing: 0, align: "left" },
                    "h3",
                  ),
                  text(`placement-${index + 1}-copy`, item.copy, { fontSize: 12, align: "left" }),
                ],
                {
                  contentWidth: false,
                  background: "#E5F3FF",
                  padding: 20,
                  radius: 10,
                  gap: 12,
                  minHeight: 195,
                },
              ),
            ),
            {
              contentWidth: false,
              direction: "Grid",
              columns: 2,
              columnsTablet: 2,
              columnsMobile: 1,
              gap: 18,
            },
          ),
        ],
        {
          contentWidth: false,
          direction: "Grid",
          columns: 2,
          columnsTablet: 2,
          columnsMobile: 1,
          gap: 20,
          marginTop: 10,
        },
      ),
    ],
    { gap: 16 },
  ),
]);

export const cloudlineAdvertiseSteps = section("advertise-how", "How sponsorship works", [
  container(
    "advertise-how-content",
    "Sponsorship steps",
    [
      heading("advertise-how-title", "How it works"),
      block(
        "ProcessSteps",
        "advertise-steps",
        "Sponsorship steps",
        {
          options: { ...defaultProcess, variant: "horizontal" },
          steps: [
            {
              title: "Say hello",
              description: "Tell us about your product and who you want to reach.",
              icon: "message",
            },
            {
              title: "Pick a placement",
              description: "Choose a format that fits your goals and budget.",
              icon: "design",
            },
            {
              title: "We write it together",
              description: "Work with us on a message that feels useful and natural for readers.",
              icon: "launch",
            },
          ],
        },
        { fontSize: 17, marginTop: 28 },
      ),
    ],
    { gap: 24 },
  ),
]);

export const cloudlinePartnerTestimonials = section(
  "advertise-testimonials",
  "Partner testimonials",
  [
    container(
      "partner-testimonials-content",
      "Partner quotes",
      [
        heading("testimonials-title", "What our partners say"),
        text("testimonials-intro", "A few words about working together."),
        block(
          "Testimonials",
          "partner-quotes",
          "Partner testimonials",
          {
            items: structuredClone(sampleTestimonials),
            settings: {
              ...defaultCarousel,
              visible: 1,
              mobileVisible: 1,
              autoplay: false,
              dots: false,
            },
            theme: {
              ...defaultTestimonialTheme,
              background: "transparent",
              authorColor: "#2370D5",
              padding: 32,
            },
          },
          { marginTop: 16 },
        ),
      ],
      { gap: 12 },
    ),
  ],
  { background: "#FFFFFF", backgroundType: "gradient", gradientTo: "#E5F3FF", gradientAngle: 110 },
);

const faq = [
  [
    "How are sponsor slots priced?",
    "Pricing depends on your placement and the issue. Share your goals through the sponsorship form so we can discuss the options.",
  ],
  [
    "Who will see my product?",
    "Use this space to describe your audience, their interests and the people your publication reaches.",
  ],
  [
    "What will my ad look like?",
    "Explain your available formats here. You can share examples and agree on the final message before it appears in an issue.",
  ],
  [
    "Do you write the ad, or do we?",
    "Describe how you work with partners on copy, links and approval. Replace this answer with your publication’s own process.",
  ],
  [
    "Can I try a single issue first?",
    "Use this answer to explain whether you offer single-issue placements, packages or other arrangements.",
  ],
  [
    "How do I get started?",
    "Open the sponsorship request form and share a few details about your product and preferred placement.",
  ],
];
export const cloudlineAdvertiseFaq = section("advertise-faq", "Sponsorship FAQs", [
  container(
    "advertise-faq-content",
    "FAQ content",
    [
      heading("advertise-faq-title", "Frequently asked questions"),
      ...faq.map(([question, answer], index) =>
        container(
          `advertise-faq-${index + 1}`,
          question,
          [
            heading(
              `advertise-faq-${index + 1}-question`,
              question,
              { align: "left", fontSize: 15, fluidText: false, letterSpacing: 0 },
              "h3",
            ),
            text(`advertise-faq-${index + 1}-answer`, answer, { align: "left", fontSize: 13 }),
          ],
          {
            contentWidth: false,
            direction: "Grid",
            columns: 2,
            columnsTablet: 2,
            columnsMobile: 1,
            gap: 24,
          },
        ),
      ),
    ],
    { gap: 28 },
  ),
]);

export const cloudlineSponsorCta = section(
  "advertise-cta",
  "Sponsorship CTA",
  [
    container(
      "sponsorship-cta-card",
      "Sponsor invitation",
      [
        container(
          "sponsorship-cta-copy",
          "Sponsor invitation text",
          [
            heading("sponsorship-cta-title", "Let’s put your product in the next issue", {
              align: "left",
              fontSize: 32,
              minFontSize: 24,
              color: "#FFFFFF",
              maxWidth: 600,
            }),
            text(
              "sponsorship-cta-description",
              "Tell us about your product and goals, and start a conversation about reaching our readers.",
              { align: "left", color: "#DDEAFF", maxWidth: 560 },
            ),
            sponsorButton("sponsorship-cta-link", "Become a sponsor ↗", {
              background: "transparent",
              align: "left",
              padding: 0,
              marginTop: 22,
            }),
          ],
          { contentWidth: false, zIndex: 2, gap: 14 },
        ),
        container(
          "sponsorship-cta-arrow",
          "Sponsor link artwork",
          [
            sponsorButton("sponsorship-cta-round-link", "↗", {
              widthMode: "Fixed",
              width: 80,
              heightMode: "Fixed",
              height: 80,
              fontSize: 42,
              padding: 0,
              verticalAlign: "middle",
              shadow: "Medium",
            }),
          ],
          { contentWidth: false, contentAlign: "right", zIndex: 2 },
        ),
        block(
          "Image",
          "sponsorship-cta-plane",
          "Decorative paper plane",
          { src: assets.plane },
          {
            position: "absolute",
            right: "8%",
            bottom: "8px",
            widthMode: "Fixed",
            width: 320,
            opacity: 12,
            fit: "Contain",
            alt: "",
          },
        ),
      ],
      {
        direction: "Grid",
        columns: 2,
        columnsTablet: 2,
        columnsMobile: 1,
        gap: 24,
        minHeight: 260,
        padding: 38,
        paddingTopMobile: 28,
        paddingRightMobile: 24,
        paddingBottomMobile: 28,
        paddingLeftMobile: 24,
        background: "#07254A",
        backgroundType: "gradient",
        gradientTo: "#09366E",
        gradientAngle: 110,
        radius: 16,
        clip: true,
      },
    ),
  ],
  { paddingTop: 20, paddingBottom: 90 },
);

export const cloudlineAdvertise: Data<
  Record<string, Record<string, unknown>>,
  Partial<WebsiteRoot>
> = {
  root: {
    props: {
      title: "Advertise with Your Publication",
      background: "#FFFFFF",
      contentWidth: 1120,
      gutter: 24,
    },
  },
  content: [
    block("SitePart", "advertise-header", "Global header", { part: "header" }),
    cloudlineAdvertiseHero,
    section(
      "advertise-white-panel",
      "Advertise content panel",
      [
        cloudlineReaders,
        cloudlinePartnerships,
        cloudlineAdvertiseSteps,
        cloudlinePartnerTestimonials,
        cloudlineAdvertiseFaq,
        cloudlineSponsorCta,
      ],
      {
        paddingTop: 0,
        paddingBottom: 20,
        outerGutter: true,
        background: "#FFFFFF",
        radius: 22,
        marginTop: -64,
        marginTopMobile: -40,
        zIndex: 2,
        gap: 0,
      },
    ),
    block(
      "SitePart",
      "advertise-footer",
      "Global footer",
      { part: "footer" },
      { marginTop: -120, marginTopMobile: -60, zIndex: 1 },
    ),
  ],
};
const sponsorFields: FormField[] = [
  {
    id: "name",
    type: "text",
    label: "Full name",
    placeholder: "Full name",
    required: true,
    width: "full",
    options: [],
  },
  {
    id: "email",
    type: "email",
    label: "Work email",
    placeholder: "Email address",
    required: true,
    width: "full",
    options: [],
  },
  {
    id: "placement",
    type: "select",
    label: "What type of sponsorship are you looking for?",
    placeholder: "Select a placement",
    required: true,
    width: "full",
    options: placements.map((item) => item.title),
  },
];
export const cloudlineSponsor: Data<
  Record<string, Record<string, unknown>>,
  Partial<WebsiteRoot>
> = {
  root: {
    props: {
      title: "Request a sponsorship",
      background: "#D5EDFF",
      contentWidth: 1120,
      gutter: 24,
      fullHeight: true,
    },
  },
  content: [
    section(
      "sponsor-page",
      "Sponsorship request",
      [
        container(
          "sponsor-content",
          "Sponsorship request content",
          [
            block(
              "Logo",
              "sponsor-logo",
              "Publication logo",
              { src: assets.logo, href: "/" },
              {
                widthMode: "Fixed",
                width: 220,
                background: "#FFFFFF",
                backgroundOpacity: 85,
                padding: 10,
                radius: 99,
                align: "center",
              },
            ),
            heading(
              "sponsor-title",
              "Request a sponsorship",
              { color: "#FFFFFF", fontSize: 42, minFontSize: 30 },
              "h1",
            ),
            text(
              "sponsor-introduction",
              "Share a few details to start a sponsorship conversation.",
              { color: "#FFFFFF", maxWidth: 450 },
            ),
            container(
              "sponsor-form-card",
              "Sponsorship form card",
              [
                block(
                  "Form",
                  "sponsor-form",
                  "Sponsorship request form",
                  {
                    fields: sponsorFields,
                    layout: "stacked",
                    submitLabel: "Send my request",
                    theme: { ...defaultFormTheme, gap: 18 },
                  },
                  { align: "left" },
                ),
              ],
              {
                contentWidth: false,
                maxWidth: 470,
                padding: 28,
                background: "#FFFFFF",
                radius: 14,
                marginTop: 12,
              },
            ),
          ],
          {
            contentWidth: false,
            maxWidth: 650,
            align: "center",
            contentAlign: "center",
            gap: 20,
            zIndex: 2,
          },
        ),
        block(
          "Image",
          "sponsor-cloud-left",
          "Decorative cloud",
          { src: assets.cloudLeft },
          {
            widthMode: "Fixed",
            width: 260,
            position: "absolute",
            left: "-40px",
            bottom: "15%",
            fit: "Contain",
            alt: "",
          },
        ),
        block(
          "Image",
          "sponsor-cloud-right",
          "Decorative cloud",
          { src: assets.cloudRight },
          {
            widthMode: "Fixed",
            width: 280,
            position: "absolute",
            right: "-20px",
            top: "15%",
            fit: "Contain",
            alt: "",
          },
        ),
      ],
      {
        minHeight: 640,
        paddingTop: 48,
        paddingBottom: 64,
        paddingTopMobile: 40,
        paddingBottomMobile: 48,
        background: "#0082EA",
        backgroundType: "gradient",
        gradientTo: "#FFFFFF",
        gradientAngle: 155,
        clip: true,
      },
    ),
  ],
};
