"use client";
/* eslint-disable @next/next/no-img-element */
import type { CSSProperties, ReactNode } from "react";
import type { Config, Fields } from "@puckeditor/core";
import type { BodyHeadingLevel, BodyProps, BodyStyle } from "./model";
import { BODY_HEADING_LEVELS, BODY_TYPES, defaultBodyHeadingStyle, defaultBodyStyle } from "./model";
import { contentUrl, normalizedBodyStyle, renderBodyVideo, renderRichText } from "./render";
import { DEFAULT_EMAIL_IMAGE } from "../puck/newsletter/render";
import styles from "./content.module.css";
import { NewsletterBodyCanvas, useNewsletterBodyTarget } from "./canvas";
import type { EditorBlockOption } from "../components/editor/editor-model";

export const BODY_BLOCKS: EditorBlockOption[] = [
  { type: "BodyText", kind: "text", name: "Text", description: "Write and format your story" },
  { type: "BodyHeading", kind: "text", name: "Heading", description: "Introduce a section" },
  { type: "BodyList", kind: "text", name: "Bulleted list", description: "Write a list with bullets" },
  { type: "BodyVideo", kind: "image", name: "YouTube video", description: "Add a linked thumbnail in Email and a player on Web" },
  { type: "BodyImage", kind: "image", name: "Image", description: "Add an image by URL" },
  {
    type: "BodyButton",
    kind: "button",
    name: "Button",
    description: "Add a link for your readers",
  },
  { type: "BodyDivider", kind: "divider", name: "Divider", description: "Separate ideas" },
  {
    type: "BodyColumns",
    kind: "columns",
    name: "Two columns",
    description: "Two editable columns",
    slots: ["left", "right"],
  },
  {
    type: "BodyContainer",
    kind: "section",
    name: "Container",
    description: "Group content blocks",
    slots: ["content"],
  },
];

const fontSizeField = { type: "number", label: "Font size (px)", min: 10, max: 48 } as const;

const styleField: Extract<Fields<{ style: BodyStyle }>["style"], { type: "object" }> = {
  type: "object",
  label: "Appearance",
  objectFields: {
    fontSize: fontSizeField,
    lineHeight: { type: "number", label: "Line height", min: 1, max: 3, step: 0.1 },
    color: { type: "text", label: "Text colour" },
    background: { type: "text", label: "Background colour" },
    padding: { type: "number", label: "Padding (px)", min: 0, max: 80 },
    radius: { type: "number", label: "Radius (px)", min: 0, max: 40 },
    gap: { type: "number", label: "Column gap (px)", min: 0, max: 60 },
    align: {
      type: "select",
      options: ["left", "center", "right"].map((value) => ({ label: value, value })),
    },
  },
};
const common = { name: { type: "text" as const, label: "Block name" }, style: styleField };
function appearance(keys: (keyof BodyStyle)[]) {
  return {
    ...styleField,
    objectFields: Object.fromEntries(
      Object.entries(styleField.objectFields ?? {}).filter(([key]) =>
        keys.includes(key as keyof BodyStyle),
      ),
    ) as typeof styleField.objectFields,
  };
}
const textAppearance = appearance([
  "fontSize",
  "lineHeight",
  "color",
  "background",
  "padding",
  "radius",
  "align",
]);
function frameStyle(value: Partial<BodyStyle>, heading?: BodyHeadingLevel): CSSProperties {
  const s = normalizedBodyStyle(value, heading);
  return {
    padding: s.padding,
    background: s.background,
    color: s.color,
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    textAlign: s.align,
    borderRadius: s.radius,
    fontFamily: "Arial,sans-serif",
  };
}
function Copy({ html }: { html: ReactNode }) {
  return typeof html === "string" ? (
    <div dangerouslySetInnerHTML={{ __html: renderRichText(html) }} />
  ) : (
    <div>{html}</div>
  );
}
const richTextField = { type: "richtext", contentEditable: true, options: { heading: false } } as const;

function Video({ style, url, thumbnail, title, editing }: BodyProps["BodyVideo"] & { editing: boolean }) {
  const target = useNewsletterBodyTarget();
  const html = renderBodyVideo({ url, thumbnail, title }, target, normalizedBodyStyle(style).radius, 552, undefined, true);
  return (
    <div style={frameStyle(style)} onClick={editing && target === "email" ? (event) => event.preventDefault() : undefined}>
      {html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <p>Add a YouTube URL</p>}
    </div>
  );
}

export const bodyConfig: Config<BodyProps> = {
  root: {
    defaultProps: {},
    fields: {},
    render: ({ children }) => (
      <NewsletterBodyCanvas>
        <div className={styles.body}>{children}</div>
      </NewsletterBodyCanvas>
    ),
  },
  components: {
    BodyText: {
      label: "Text",
      fields: {
        ...common,
        style: textAppearance,
        html: richTextField,
      },
      defaultProps: {
        name: "Text",
        style: { ...defaultBodyStyle },
        html: "<p>Start writing your story…</p>",
      },
      render: ({ style, html }) => (
        <div style={frameStyle(style)}>
          <Copy html={html} />
        </div>
      ),
    },
    BodyList: {
      label: "Bulleted list",
      fields: { ...common, style: textAppearance, html: richTextField },
      defaultProps: {
        name: "Bulleted list",
        style: { ...defaultBodyStyle },
        html: "<ul><li><p>List item</p></li></ul>",
      },
      render: ({ style, html }) => (
        <div style={frameStyle(style)}>
          <Copy html={html} />
        </div>
      ),
    },
    BodyHeading: {
      label: "Heading",
      fields: {
        ...common,
        style: { ...textAppearance, objectFields: { ...textAppearance.objectFields, fontSize: fontSizeField } },
        html: { type: "text", contentEditable: true, label: "Heading" },
        level: {
          type: "select",
          options: BODY_HEADING_LEVELS.map((value) => ({ label: value.toUpperCase(), value })),
        },
      },
      defaultProps: {
        name: "Heading",
        style: { ...defaultBodyHeadingStyle },
        html: "A new idea",
        level: "h2",
      },
      render: ({ style, html, level: Tag }) => (
        <div style={frameStyle(style, Tag)}>
          <Tag style={{ fontSize: "inherit", lineHeight: "inherit", margin: 0 }}>
            {html as ReactNode}
          </Tag>
        </div>
      ),
    },
    BodyImage: {
      label: "Image",
      fields: {
        ...common,
        style: appearance(["padding", "background", "radius"]),
        src: { type: "text", label: "Image URL" },
        alt: { type: "text", label: "Alt text" },
      },
      defaultProps: {
        name: "Image",
        style: { ...defaultBodyStyle },
        src: DEFAULT_EMAIL_IMAGE,
        alt: "Describe your image",
      },
      render: ({ style, src, alt }) => (
        <div style={frameStyle(style)}>
          {contentUrl(src, { web: true, image: true }) ? (
            <img
              src={contentUrl(src, { web: true, image: true })!}
              alt={alt}
              style={{ width: "100%", height: "auto", borderRadius: style.radius }}
            />
          ) : (
            <p>Choose an image URL</p>
          )}
        </div>
      ),
    },
    BodyVideo: {
      label: "YouTube video",
      fields: {
        ...common,
        style: appearance(["padding", "background", "radius"]),
        url: { type: "text", label: "YouTube URL" },
        thumbnail: { type: "text", label: "Thumbnail URL (optional)" },
        title: { type: "text", label: "Video title" },
      },
      defaultProps: { name: "YouTube video", style: { ...defaultBodyStyle }, url: "", thumbnail: "", title: "" },
      render: ({ puck, style, url, thumbnail, title, name }) => (
        <Video style={style} url={url} thumbnail={thumbnail} title={title} name={name} editing={puck.isEditing} />
      ),
    },
    BodyButton: {
      label: "Button",
      fields: {
        ...common,
        style: appearance(["padding", "background", "radius", "fontSize", "lineHeight", "align"]),
        label: { type: "text" },
        href: { type: "text", label: "Link" },
      },
      defaultProps: {
        name: "Button",
        style: { ...defaultBodyStyle },
        label: "Read more",
        href: "https://example.com",
      },
      render: ({ style, label, href, puck }) => (
        <div style={frameStyle(style)}>
          <a
            href={contentUrl(href, { web: true }) ?? "#"}
            onClick={puck.isEditing ? (event) => event.preventDefault() : undefined}
            className={styles.bodyButton}
          >
            {label}
          </a>
        </div>
      ),
    },
    BodyDivider: {
      label: "Divider",
      fields: { name: common.name, style: appearance(["padding", "background"]) },
      defaultProps: { name: "Divider", style: { ...defaultBodyStyle } },
      render: ({ style }) => (
        <div style={frameStyle(style)}>
          <hr style={{ border: 0, borderTop: "1px solid #dce5ef" }} />
        </div>
      ),
    },
    BodyColumns: {
      label: "Two columns",
      fields: {
        name: common.name,
        style: appearance(["padding", "background", "radius", "gap"]),
        left: { type: "slot", allow: [...BODY_TYPES] },
        right: { type: "slot", allow: [...BODY_TYPES] },
      },
      defaultProps: { name: "Two columns", style: { ...defaultBodyStyle }, left: [], right: [] },
      render: ({ style, left: Left, right: Right }) => (
        <div style={frameStyle(style)}>
          <div className={styles.columns} style={{ gap: style.gap }}>
            <Left minEmptyHeight={100} />
            <Right minEmptyHeight={100} />
          </div>
        </div>
      ),
    },
    BodyContainer: {
      label: "Container",
      fields: {
        name: common.name,
        style: appearance(["padding", "background", "radius"]),
        content: { type: "slot", allow: [...BODY_TYPES] },
      },
      defaultProps: { name: "Container", style: { ...defaultBodyStyle }, content: [] },
      render: ({ style, content: Content }) => (
        <div style={frameStyle(style)}>
          <Content minEmptyHeight={100} />
        </div>
      ),
    },
  },
};
