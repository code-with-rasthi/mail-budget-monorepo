import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultQuery, websiteStyle, type WebsiteBlockType } from "../../model.ts";
import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import type { WebsiteTemplate } from "../template-model";

export const ink = "#111211";
export const green = "#1D4938";
export const white = "#FFFFFF";
const muted = "#4D5954";

export function block(
  type: WebsiteBlockType,
  id: string,
  name: string,
  style: Partial<BlockStyle> = {},
  props: Record<string, unknown> = {},
): ComponentData {
  return {
    type,
    props: {
      id: `forma-${id}`,
      name,
      style: websiteStyle(type, { color: ink, ...style }),
      ...props,
    },
  };
}

const sectionStyle: Partial<BlockStyle> = {
  align: "center",
  maxWidth: 1440,
  gap: 40,
  paddingTop: 82,
  paddingBottom: 82,
  paddingLeft: 36,
  paddingRight: 36,
  responsive: {
    tablet: { paddingTop: 56, paddingBottom: 56, paddingLeft: 28, paddingRight: 28 },
    mobile: { paddingTop: 40, paddingBottom: 40, paddingLeft: 18, paddingRight: 18, gap: 24 },
  },
};

export const section = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Section", id, name, { ...sectionStyle, ...style }, { content, anchor: id });

export const group = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Container", id, name, { gap: 20, ...style }, { content });

export const twoColumns = {
  direction: "Grid",
  columns: 2,
  columnsTablet: 2,
  columnsMobile: 1,
  gap: 34,
} satisfies Partial<BlockStyle>;

export const displayStyle = {
  font: "Anton",
  fontSize: 112,
  fluidText: true,
  minFontSize: 43,
  letterSpacing: -0.9,
  lineHeight: 1.03,
} satisfies Partial<BlockStyle>;

export const title = (id: string, value: string, style: Partial<BlockStyle> = {}, level = "h2") =>
  block(
    "Heading",
    id,
    value.replaceAll("\n", " "),
    { ...displayStyle, ...style },
    { text: value, level },
  );

export const splitTitle = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  title(id, value, { cssClass: "forma-split-title", ...style });

export const copy = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Text",
    id,
    id.replaceAll("-", " "),
    { fontSize: 16, color: muted, lineHeight: 1.45, ...style },
    { text: value },
  );

export const photo = (id: string, src: string, alt: string, style: Partial<BlockStyle> = {}) =>
  block("Image", id, alt, { alt, radius: 4, fit: "Cover", ...style }, { src });

export const sitePart = (id: string, part: "header" | "footer") =>
  block("SitePart", `${id}-${part}`, `Global ${part}`, {}, { part });

export const link = (
  id: string,
  label: string,
  url: string,
  pageId?: string,
  style: Partial<BlockStyle> = {},
) =>
  block(
    "Button",
    id,
    label,
    {
      widthMode: "Hug",
      label,
      url,
      fontSize: 14,
      paddingTop: 8,
      paddingBottom: 8,
      paddingLeft: 0,
      paddingRight: 0,
      ...style,
    },
    { icon: "none", ...(pageId ? { pageId } : {}) },
  );

export const signupTheme = {
  background: white,
  inputColor: ink,
  placeholderColor: "#58645E",
  buttonBackground: green,
  buttonColor: white,
  radius: 3,
  buttonRadius: 2,
};

export const signup = (id: string) =>
  block(
    "SubscribeForm",
    id,
    "Newsletter signup",
    { maxWidth: 535 },
    {
      placeholder: "Email address",
      label: "Subscribe",
      showIcon: false,
      compact: false,
      theme: signupTheme,
    },
  );

export function hero(
  id: string,
  value: string,
  description: string,
  image: string,
  extra?: ComponentData,
) {
  const home = id === "home";
  return block(
    "Section",
    `${id}-hero`,
    "Page hero",
    {
      background: "#202E28",
      backgroundType: "image",
      backgroundImage: image,
      backgroundPosition: "center center",
      backgroundPositionMobile: "right center",
      cssClass: "forma-hero",
    },
    {
      content: [
        section(
          `${id}-hero-content`,
          "Hero content",
          [
            group(
              `${id}-hero-columns`,
              "Introduction and action",
              [
                title(
                  `${id}-title`,
                  value,
                  { fontSize: home ? 126 : 108, minFontSize: 44, color: white },
                  "h1",
                ),
                group(
                  `${id}-hero-details`,
                  "Hero description",
                  [
                    copy(`${id}-intro`, description, { color: white, maxWidth: 505 }),
                    ...(extra ? [extra] : []),
                  ],
                  { gap: 18, cssClass: "forma-hero-details" },
                ),
              ],
              { ...twoColumns, cssClass: "forma-hero-columns" },
            ),
          ],
          {
            paddingTop: 72,
            paddingBottom: 56,
            minHeight: home ? 700 : 500,
            verticalAlign: "bottom",
            responsive: {
              tablet: { minHeight: home ? 555 : 395, paddingLeft: 28, paddingRight: 28 },
              mobile: {
                minHeight: home ? 470 : 350,
                paddingLeft: 18,
                paddingRight: 18,
                paddingBottom: 32,
              },
            },
          },
        ),
      ],
    },
  );
}

export const posts = (
  id: string,
  layout: "lead-list" | "grid" | "alternating",
  query: Partial<typeof defaultQuery>,
  props: Record<string, unknown> = {},
  style: Partial<BlockStyle> = {},
) =>
  block("Posts", id, "Articles", style, {
    dataSource: "shared-demo",
    layout,
    query: { ...defaultQuery, ...query },
    cardAppearance: "editorial",
    showMeta: true,
    cardRadius: 4,
    ...props,
  });

export const newsletterCta = (id: string) =>
  block(
    "Section",
    `${id}-signup-band`,
    "Subscribe",
    {
      background: green,
    },
    {
      anchor: "subscribe",
      content: [
        section(
          `${id}-signup-content`,
          "Subscribe content",
          [
            group(
              `${id}-signup-columns`,
              "Subscribe",
              [
                group(
                  `${id}-signup-copy`,
                  "Newsletter details",
                  [
                    title(`${id}-subscribe-title`, "SUBSCRIBE", {
                      color: white,
                      fontSize: 65,
                      minFontSize: 36,
                    }),
                    copy(
                      `${id}-subscribe-description`,
                      "Get original stories and fresh perspectives delivered straight to your inbox.",
                      { color: "#E4EEE8", maxWidth: 490 },
                    ),
                  ],
                  { gap: 10 },
                ),
                signup(`${id}-subscribe-form`),
              ],
              { ...twoColumns, alignItems: "center" },
            ),
          ],
          { paddingTop: 56, paddingBottom: 56 },
        ),
      ],
    },
  );

const contactFields: FormField[] = [
  {
    id: "name",
    label: "Name",
    type: "text",
    placeholder: "Your name",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "email",
    label: "Email",
    type: "email",
    placeholder: "Your email address",
    required: true,
    width: "half",
    options: [],
  },
  {
    id: "subject",
    label: "Subject",
    type: "text",
    placeholder: "What would you like to discuss?",
    required: false,
    width: "full",
    options: [],
  },
  {
    id: "message",
    label: "Message",
    type: "textarea",
    placeholder: "Tell us a little more",
    required: true,
    width: "full",
    options: [],
  },
];

export const inquiry = (id: string, heading: string, description: string) =>
  block(
    "Section",
    id,
    "Inquiry",
    { background: green },
    {
      anchor: "inquiry",
      content: [
        section(`${id}-content`, "Inquiry content", [
          group(
            `${id}-columns`,
            "Inquiry",
            [
              group(`${id}-intro`, "Inquiry introduction", [
                title(`${id}-title`, heading, { color: white, fontSize: 86 }),
                copy(`${id}-description`, description, { color: "#E4EEE8", maxWidth: 370 }),
              ]),
              block(
                "Form",
                `${id}-form`,
                "Inquiry form",
                {},
                {
                  layout: "two-column",
                  fields: contactFields,
                  submitLabel: "Send message",
                  theme: {
                    ...defaultFormTheme,
                    labelColor: white,
                    fieldBackground: "#193D2F",
                    fieldColor: white,
                    placeholderColor: "#B8CCC1",
                    borderColor: "#719081",
                    focusColor: white,
                    errorColor: "#FFD5C7",
                    buttonRadius: 3,
                    buttonBackground: white,
                    buttonColor: green,
                    buttonHover: "#DFEBE4",
                    radius: 3,
                  },
                },
              ),
            ],
            twoColumns,
          ),
        ]),
      ],
    },
  );

const pageCss = `
:scope { padding-top: 0; color: #111211; }
.forma-split-title > :is(h1, h2) { padding-inline-start: min(12cqw, 172px); text-indent: max(-12cqw, -172px); }
.forma-hero::after {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(0deg, rgb(7 18 14 / .84), rgb(7 18 14 / .25) 56%, rgb(7 18 14 / .13)),
    linear-gradient(90deg, rgb(7 18 14 / .5), transparent 65%);
}
.forma-hero > div { position: relative; z-index: 1; }
.forma-hero-columns > [data-direction="Grid"] { grid-template-columns: 1.45fr 1fr; }
.forma-hero-details { align-self: end; }
.forma-interest-row > [data-direction="Grid"] { grid-template-columns: 1fr 2.7fr; align-items: start; }
.forma-interest-row img { aspect-ratio: 2.2; object-fit: cover; }
.forma-section-top > [data-direction="Grid"] { grid-template-columns: minmax(0, 1fr) auto; align-items: end; }
.forma-article-title h1 { text-transform: uppercase; }
.forma-publication-photos { position: relative; }
.forma-publication-photos img { object-fit: cover; }
@container (max-width: 620px) {
  .forma-split-title > :is(h1, h2) { padding-inline-start: 0; text-indent: 0; }
  .forma-hero-columns > [data-direction="Grid"],
  .forma-interest-row > [data-direction="Grid"],
  .forma-section-top > [data-direction="Grid"] { grid-template-columns: minmax(0, 1fr); }
  .forma-interest-row img { aspect-ratio: 1.6; }
}
`;

const pageRoot = (name: string) => ({
  title: name,
  background: white,
  contentWidth: 1368,
  gutter: 24,
  customCss: pageCss,
});

export const page = (id: string, name: string, path: string, content: ComponentData[]) =>
  ({
    id,
    name,
    path,
    data: {
      root: { props: pageRoot(name) },
      content: [sitePart(id, "header"), ...content, newsletterCta(id), sitePart(id, "footer")],
    },
  }) satisfies WebsiteTemplate["pages"][number];
