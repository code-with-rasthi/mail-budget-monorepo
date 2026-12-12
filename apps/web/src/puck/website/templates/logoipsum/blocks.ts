import type { ComponentData, Data } from "@puckeditor/core";
import {
  defaultBlockStyle,
  type BlockStyle,
  type BlockKind,
} from "../../../../components/editor/mock-data.ts";
import type { WebsiteBlockType, WebsiteRoot } from "../../model";

export type TemplateDocument = Data<Record<string, Record<string, unknown>>, Partial<WebsiteRoot>>;

// These are ordinary registered website blocks, with complete, independently editable props.
export function block(
  type: WebsiteBlockType,
  id: string,
  name: string,
  style: Partial<BlockStyle> = {},
  props: Record<string, unknown> = {},
): ComponentData {
  const kind: BlockKind =
    type === "Logo" || type === "Image"
      ? "image"
      : type === "Button"
        ? "button"
        : type === "SubscribeForm"
          ? "form"
          : [
                "Heading",
                "Text",
                "RichText",
                "Menu",
                "ArticleTitle",
                "ArticleExcerpt",
                "ArticleAuthors",
                "ArticleShare",
              ].includes(type)
            ? "text"
            : "section";
  return {
    type,
    props: {
      id,
      name,
      style: {
        ...defaultBlockStyle({ id, name, kind }),
        styleVersion: 2,
        widthMode: "Fill",
        heightMode: "Hug",
        padding: 0,
        font: "Geist",
        fontSize: 16,
        color: "#102A3A",
        background: "transparent",
        ...style,
      },
      ...props,
    },
  };
}
export const container = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
) => block("Container", id, name, { gap: 24, ...style }, { content });
export const section = (
  id: string,
  name: string,
  content: ComponentData[],
  style: Partial<BlockStyle> = {},
  anchor?: string,
) => block("Section", id, name, { gap: 24, ...style }, { content, ...(anchor ? { anchor } : {}) });
export const text = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block("Text", id, id.replaceAll("-", " "), { lineHeight: 1.5, ...style }, { text: value });
export const heading = (id: string, value: string, style: Partial<BlockStyle> = {}, level = "h2") =>
  block(
    "Heading",
    id,
    value.replaceAll("\n", " "),
    { fontSize: 40, weight: "Regular", lineHeight: 1.1, letterSpacing: -1.3, ...style },
    { text: value, level },
  );
export const sitePart = (part: "header" | "footer", id: string, style: Partial<BlockStyle> = {}) =>
  block("SitePart", id, `Global ${part}`, style, { part });
export const pageRoot = (title: string) => ({
  title,
  background: "#FFFFFF",
  contentWidth: 1280,
  gutter: 16,
});
