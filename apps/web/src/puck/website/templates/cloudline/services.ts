import type { ComponentData, Data } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { websiteStyle, type WebsiteBlockType, type WebsiteRoot } from "../../model";
import {
  defaultFormTheme,
  defaultInquiryFields,
  defaultProcess,
  defaultProcessSteps,
} from "../../builder-model";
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
    text.replaceAll("\n", " "),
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
const text = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Text",
    id,
    id.replaceAll("-", " "),
    { text: value },
    { align: "center", fontSize: 14, lineHeight: 1.5, color: "#6D788F", ...style },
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
) => block("Section", id, name, { content }, { paddingTop: 70, paddingBottom: 70, ...style });

export const cloudlineServicesHero = structuredClone(cloudlineAboutHero);
function serviceHero(items: ComponentData[]) {
  items.forEach((item) => {
    item.props.id = String(item.props.id).replace(/^about-/, "services-");
    item.props.name = String(item.props.name).replace(/^About/, "Services");
    if (item.type === "Heading") {
      item.props.text = "Newsletter design\nservices";
      item.props.name = "Services title";
    }
    if (item.type === "Text") {
      item.props.text =
        "From your website to every thumbnail, we help\nnewsletters look sharp, feel consistent, and grow faster.";
      item.props.name = "Services subtitle";
    }
    if (Array.isArray(item.props.content)) serviceHero(item.props.content);
  });
}
serviceHero([cloudlineServicesHero]);
cloudlineServicesHero.props.name = "Services hero";

const serviceCard = (number: number, src: string, style: Partial<BlockStyle> = {}) =>
  container(
    `service-card-${number}`,
    `Service card ${number}`,
    [
      block(
        "Image",
        `service-${number}-image`,
        `Service ${number} placeholder image`,
        { src },
        { alt: `Service ${number} image placeholder` },
      ),
      container(
        `service-${number}-body`,
        `Service ${number} content`,
        [
          heading(
            `service-${number}-title`,
            `Service ${["one", "two", "three", "four"][number - 1]}`,
            { align: "left", fontSize: 18, minFontSize: 16, fluidText: false, letterSpacing: 0 },
            "h3",
          ),
          text(
            `service-${number}-description`,
            "Placeholder description for this service. Replace it with what you offer and who it helps.",
            { align: "left", fontSize: 13 },
          ),
        ],
        {
          contentWidth: false,
          padding: 18,
          gap: number === 4 ? 24 : 8,
          ...(number === 4 && {
            direction: "Grid",
            columns: 2,
            columnsTablet: 2,
            columnsMobile: 1,
          }),
        },
      ),
    ],
    { contentWidth: false, gap: 0, background: "#E5F3FF", radius: 8, clip: true, ...style },
  );

export const cloudlineWhatWeDo = section(
  "services-what",
  "What we do",
  [
    container(
      "services-what-content",
      "Services content",
      [
        heading("services-what-heading", "What we do"),
        text(
          "services-what-intro",
          "Placeholder introduction to your services. Share what you create and how it helps your readers.",
          { maxWidth: 600, align: "center" },
        ),
        container(
          "services-cards",
          "Services card grid",
          [
            serviceCard(1, assets.servicePortrait, { rowSpan: 2 }),
            serviceCard(2, assets.serviceCard),
            serviceCard(3, assets.serviceCard),
            serviceCard(4, assets.serviceWide, { columnSpan: 2 }),
          ],
          {
            contentWidth: false,
            direction: "Grid",
            columns: 3,
            columnsTablet: 2,
            columnsMobile: 1,
            gap: 20,
            marginTop: 16,
          },
        ),
      ],
      { gap: 18 },
    ),
  ],
  { paddingTop: 70, paddingBottom: 60 },
);

export const cloudlineHowItWorks = section(
  "services-how",
  "How it works",
  [
    container(
      "services-how-content",
      "Process content",
      [
        heading("services-how-heading", "How it works"),
        text(
          "services-how-intro",
          "Three simple steps from first message to a newsletter that looks the part.",
        ),
        block(
          "ProcessSteps",
          "services-process",
          "Services process steps",
          { steps: structuredClone(defaultProcessSteps), options: { ...defaultProcess } },
          { fontSize: 17, lineHeight: 1.4, marginTop: 24 },
        ),
      ],
      { gap: 18 },
    ),
  ],
  { paddingTop: 60, paddingBottom: 90 },
);

export const cloudlineWhyUs = section(
  "services-why",
  "Why Your Publication",
  [
    container(
      "services-why-content",
      "Why choose us content",
      [
        heading("services-why-heading", "Why Your Publication?"),
        block(
          "RichText",
          "services-why-text",
          "Why choose us formatted text",
          {
            html: "<p>We run a <strong>newsletter</strong> ourselves, so we <strong>design</strong> for how readers actually scan, <strong>click and subscribe</strong>.<br>Every layout, thumbnail and template is built to be <strong>clear, fast and easy to read</strong>, from the inbox to your website.</p>",
            accentColor: "#2370D5",
          },
          {
            fontSize: 23,
            minFontSize: 18,
            fluidText: true,
            lineHeight: 1.4,
            align: "center",
            maxWidth: 760,
          },
        ),
      ],
      { gap: 34 },
    ),
  ],
  {
    background: "#FFFFFF",
    backgroundType: "gradient",
    gradientTo: "#E5F3FF",
    gradientAngle: 110,
    paddingTop: 85,
    paddingBottom: 85,
  },
);

export const cloudlineInquiry = section(
  "services-inquiry",
  "Service inquiry",
  [
    container(
      "services-inquiry-content",
      "Inquiry content",
      [
        heading("services-inquiry-heading", "Ready to give your\nnewsletter a glow-up?", {
          maxWidth: 500,
        }),
        text(
          "services-inquiry-intro",
          "Share a few details and we’ll come back with ideas, a timeline and a clear quote.",
          { maxWidth: 600 },
        ),
        block(
          "Form",
          "services-inquiry-form",
          "Service request form",
          {
            fields: structuredClone(defaultInquiryFields),
            layout: "stacked",
            submitLabel: "Send my request",
            theme: { ...defaultFormTheme },
          },
          { maxWidth: 440, align: "center", marginTop: 20 },
        ),
      ],
      { gap: 18 },
    ),
  ],
  { paddingTop: 90, paddingBottom: 100 },
);

export const cloudlineServices: Data<
  Record<string, Record<string, unknown>>,
  Partial<WebsiteRoot>
> = {
  root: {
    props: {
      title: "Newsletter design services",
      background: "#FFFFFF",
      contentWidth: 1120,
      gutter: 24,
    },
  },
  content: [
    block("SitePart", "services-header", "Global header", { part: "header" }),
    cloudlineServicesHero,
    section(
      "services-white-panel",
      "Services content panel",
      [cloudlineWhatWeDo, cloudlineHowItWorks, cloudlineWhyUs, cloudlineInquiry],
      {
        paddingTop: 0,
        paddingBottom: 20,
        outerGutter: true,
        background: "#FFFFFF",
        radius: 22,
        marginTop: -64,
        marginTopMobile: -40,
        position: "relative",
        zIndex: 2,
        gap: 0,
      },
    ),
    block(
      "SitePart",
      "services-footer",
      "Global footer",
      { part: "footer" },
      { marginTop: -120, marginTopMobile: -60, position: "relative", zIndex: 1 },
    ),
  ],
};
