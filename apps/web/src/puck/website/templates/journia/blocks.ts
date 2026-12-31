import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { websiteStyle, defaultQuery, type WebsiteBlockType, type WebsiteRoot } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model";
import { journiaAssets as assets } from "./assets.ts";
import { pageCss } from "./styles.ts";
export const ink = "#1F303E",
  paper = "#FFFDF8",
  muted = "#516774",
  sand = "#F5F2E9";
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
      id: "journia-" + id,
      name,
      style: websiteStyle(type, { color: ink, font: "DM Sans", useSiteFont: false, ...style }),
      ...props,
    },
  };
}
export const grid = (columns = 2): Partial<BlockStyle> => ({
  direction: "Grid",
  columns,
  columnsTablet: columns,
  columnsMobile: 1,
  gap: 24,
});
export const group = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Container", id, name, { gap: 18, ...style }, { content });
export const section = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => {
  const { responsive, ...overrides } = style;
  return block(
    "Section",
    id,
    name,
    {
      maxWidth: 1440,
      align: "center",
      paddingTop: 90,
      paddingBottom: 90,
      paddingLeft: 80,
      paddingRight: 80,
      gap: 48,
      ...overrides,
      responsive: {
        tablet: { paddingTop: 56, paddingBottom: 56, paddingLeft: 44, paddingRight: 44, ...responsive?.tablet },
        mobile: { paddingLeft: 22, paddingRight: 22, paddingTop: 42, paddingBottom: 42, gap: 28, ...responsive?.mobile },
      },
    },
    { content, anchor: id },
  );
};
export const heading = (id: string, text: string, style: Partial<BlockStyle> = {}, level = "h2") =>
  block(
    "Heading",
    id,
    text.replaceAll("\n", " "),
    {
      fontSize: 48,
      minFontSize: 29,
      fluidText: true,
      weight: "Medium",
      letterSpacing: -1.8,
      lineHeight: 1.12,
      ...style,
    },
    { text, level },
  );
export const text = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block(
    "Text",
    id,
    id.replaceAll("-", " "),
    { fontSize: 16, color: muted, lineHeight: 1.55, ...style },
    { text: value },
  );
export const photo = (
  id: string,
  src: string,
  alt: string,
  height = 300,
  style: Partial<BlockStyle> = {},
  loading: "eager" | "lazy" = "lazy",
) =>
  block(
    "Image",
    id,
    alt,
    {
      heightMode: "Fixed",
      height,
      fit: "Cover",
      alt,
      radius: 12,
      responsive: { mobile: { height: Math.min(height, 250) } },
      ...style,
    },
    { src, loading },
  );
export const button = (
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
      paddingTop: 9,
      paddingBottom: 9,
      paddingLeft: 24,
      paddingRight: 24,
      radius: 99,
      borderWidth: 1,
      borderColor: "#C7CCCD",
      ...style,
    },
    { icon: "none", ...(pageId ? { pageId } : {}) },
  );
export const signup = (id: string) =>
  block(
    "SubscribeForm",
    id,
    "Newsletter signup",
    { maxWidth: 534 },
    {
      placeholder: "Email address",
      label: "Subscribe",
      compact: false,
      layout: "inline",
      showIcon: false,
      theme: {
        background: "#FFFFFF",
        inputColor: ink,
        placeholderColor: muted,
        buttonBackground: ink,
        buttonColor: "#FFFFFF",
        radius: 99,
        buttonRadius: 99,
        inputSize: 14,
        buttonSize: 14,
      },
    },
  );
export const dark: Partial<BlockStyle> = {
  background: ink,
  backgroundType: "gradient",
  gradientTo: "#365569",
  gradientAngle: 145,
  color: "#FFFFFF",
};
export const intro = (id: string, title: string, detail: string, actions: ComponentData[] = [], style: Partial<BlockStyle> = {}) =>
  section(
    id,
    title,
    [
      group(
        id + "-content",
        title,
        [
          heading(
            id + "-title",
            title,
            { color: "#FFFFFF", fontSize: 64, minFontSize: 36, align: "center", maxWidth: 720 },
            "h1",
          ),
          text(id + "-detail", detail, { color: "#E4EAED", align: "center", maxWidth: 560 }),
          ...actions,
        ],
        { maxWidth: 750, align: "center", alignItems: "center", gap: 26 },
      ),
    ],
    {
      ...dark,
      radius: 14,
      outerGutter: true,
      minHeight: 334,
      verticalAlign: "middle",
      paddingTop: 88,
      paddingBottom: 88,
      ...style,
    },
  );
export const sectionHeading = (id: string, title: string, detail: string) =>
  group(
    id,
    title,
    [
      heading(id + "-title", title, { align: "center" }),
      text(id + "-detail", detail, { align: "center", maxWidth: 460 }),
    ],
    { alignItems: "center", gap: 12 },
  );
export const posts = (
  id: string,
  layout = "grid",
  count = 3,
  props: Record<string, unknown> = {},
  style: Partial<BlockStyle> = {},
) =>
  block(
    "Posts",
    id,
    "Article query",
    style,
    {
      dataSource: "shared-demo",
      layout,
      query: { ...defaultQuery, count },
      cardAppearance: "overlay",
      cardRadius: 12,
      showMeta: true,
      ...props,
    },
  );
export const signupSection = section(
  "subscribe",
  "Good stories. Better perspectives.",
  [
    group(
      "signup-columns",
      "Stay in the loop",
      [
        group("signup-copy", "Signup introduction", [
          heading("signup-heading", "Good stories. Better\nperspectives.", {
            color: "#FFFFFF",
            fontSize: 48,
          }),
          text(
            "signup-detail",
            "Get thoughtful articles, fresh perspectives, and meaningful insights delivered to your inbox.",
            { color: "#DAE4EA", maxWidth: 440 },
          ),
          signup("footer-signup"),
          text("signup-note", "Free to read. Unsubscribe anytime.", {
            color: "#C2D1DB",
            fontSize: 12,
          }),
        ]),
        photo(
          "signup-architecture",
          assets.architecture,
          "Modern architecture against a clear sky",
          335,
        ),
      ],
      { ...grid(), align: "center", alignItems: "center", maxWidth: 1280, gap: 48, responsive: { mobile: { gap: 24 } } },
    ),
  ],
  { maxWidth: 0, background: ink, radiusTopLeft: 14, radiusTopRight: 14 },
);
export const part = (id: string, value: "header" | "footer") =>
  block("SitePart", id + "-" + value, "Global " + value, {}, { part: value });

export function page(
  id: string,
  name: string,
  path: string,
  content: ComponentData[],
  includeSignup = true,
  additionalCss = "",
): WebsiteTemplate["pages"][number] {
  const props: Partial<WebsiteRoot> = { title: name, background: paper, contentWidth: 1280, gutter: 18, customCss: pageCss + additionalCss };
  return {
    id, name, path,
    data: {
      root: { props },
      content: [part(id, "header"), ...content, ...(includeSignup ? [signupSection] : []), part(id, "footer")],
    },
  };
}

export const cards = (id: string, items: [string, string, string?][], fill = "transparent") =>
  group(
    id,
    id.replaceAll("-", " "),
    items.map(([name, detail, icon], index) =>
      group(
        id + "-" + index,
        name,
        [
          ...(icon
            ? [
                photo(id + "-icon-" + index, icon, name + " icon", 28, {
                  widthMode: "Fixed",
                  width: 28,
                  fit: "Contain",
                  radius: 0,
                }),
              ]
            : []),
          heading(
            id + "-heading-" + index,
            name,
            { fontSize: 22, minFontSize: 20, letterSpacing: -0.6 },
            "h3",
          ),
          text(id + "-copy-" + index, detail, { fontSize: 15 }),
        ],
        {
          background: fill,
          borderWidth: 1,
          borderColor: "#E4E2DC",
          radius: 10,
          padding: 26,
          gap: 13,
        },
      ),
    ),
    grid(items.length),
  );
