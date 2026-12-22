"use client";
/* eslint-disable @next/next/no-img-element */
import type { CSSProperties, ReactNode } from "react";
import type { Config, Fields } from "@puckeditor/core";
import type { BodyProps, BodyStyle } from "./model";
import { BODY_FONTS, BODY_HEADING_LEVELS, BODY_TYPES, defaultBodyHeadingStyle, defaultBodyStyle } from "./model";
import { bodyButtonColors, bodyFont, labeledDivider, linearBackground, contentUrl, normalizedBodyStyle, renderBodyVideo, renderRichText } from "./render";
import { DEFAULT_EMAIL_IMAGE } from "../puck/newsletter/render";
import styles from "./content.module.css";
import { newsletterRichTextField } from "./newsletter-rich-text";
import { NewsletterBodyCanvas, useNewsletterBodyTarget, useNewsletterColumnDevice } from "./canvas";
import type { EditorBlockOption } from "../components/editor/editor-model";
import { COLUMN_SLOTS, columnDeviceWidths, columnTrackStyles } from "../puck/shared/columns";
import { newsletterColumnWidths } from "./columns";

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
    name: "Columns",
    description: "Responsive columns with adjustable widths",
    slots: [...COLUMN_SLOTS],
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
    font: { type: "select", label: "Font family", options: BODY_FONTS.map((value) => ({ label: value, value })) },
    fontWeight: { type: "radio", label: "Font weight", options: [
      { label: "Regular", value: 400 }, { label: "Bold", value: 700 },
    ] },
    fontStyle: { type: "select", label: "Font style", options: [
      { label: "Regular", value: "normal" }, { label: "Italic", value: "italic" },
    ] },
    lineHeight: { type: "number", label: "Line height", min: 1, max: 3, step: 0.1 },
    color: { type: "text", label: "Text colour" },
    background: { type: "text", label: "Background colour" },
    buttonFill: { type: "text", label: "Button fill" },
    buttonTextColor: { type: "text", label: "Button text color" },
    gradientTo: { type: "text", label: "Gradient end colour" },
    gradientAngle: { type: "number", label: "Angle", min: 0, max: 360 },
    borderColor: { type: "text", label: "Border color" },
    borderWidth: { type: "number", label: "Border width", min: 0, max: 8 },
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
const textStyleKeys: (keyof BodyStyle)[] = [
  "font", "fontStyle", "fontSize",
  "lineHeight",
  "color",
  "background",
  "padding",
  "radius",
  "align",
];
const textAppearance = appearance(textStyleKeys);
const headingAppearance = appearance([...textStyleKeys, "fontWeight"]);
function frameStyle(s: BodyStyle): CSSProperties {
  return {
    padding: s.padding,
    backgroundColor: s.background,
    color: s.color,
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    textAlign: s.align,
    borderRadius: s.radius,
    fontFamily: bodyFont(s.font),
    fontStyle: s.fontStyle,
  };
}
function Copy({ html }: { html: ReactNode }) {
  return typeof html === "string" ? (
    <div dangerouslySetInnerHTML={{ __html: renderRichText(html) }} />
  ) : (
    <div>{html}</div>
  );
}
function Video({ style, url, thumbnail, title, editing }: BodyProps["BodyVideo"] & { editing: boolean }) {
  const target = useNewsletterBodyTarget();
  const html = renderBodyVideo({ url, thumbnail, title }, target, normalizedBodyStyle(style).radius, 552, undefined, true);
  return (
    <div style={frameStyle(normalizedBodyStyle(style))} onClick={editing && target === "email" ? (event) => event.preventDefault() : undefined}>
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
        html: newsletterRichTextField,
      },
      defaultProps: {
        name: "Text",
        style: { ...defaultBodyStyle },
        html: "<p>Start writing your story…</p>",
      },
      render: ({ style, html }) => (
        <div style={frameStyle(normalizedBodyStyle(style))}>
          <Copy html={html} />
        </div>
      ),
    },
    BodyList: {
      label: "Bulleted list",
      fields: { ...common, style: textAppearance, html: newsletterRichTextField },
      defaultProps: {
        name: "Bulleted list",
        style: { ...defaultBodyStyle },
        html: "<ul><li><p>List item</p></li></ul>",
      },
      render: ({ style, html }) => (
        <div style={frameStyle(normalizedBodyStyle(style))}>
          <Copy html={html} />
        </div>
      ),
    },
    BodyHeading: {
      label: "Heading",
      fields: {
        ...common,
        style: { ...headingAppearance, objectFields: { ...headingAppearance.objectFields, fontSize: fontSizeField } },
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
      render: ({ style, html, level: Tag }) => {
        const normalized = normalizedBodyStyle(style, Tag);
        return (
          <div style={frameStyle(normalized)}>
            <Tag style={{ fontSize: "inherit", lineHeight: "inherit", fontWeight: normalized.fontWeight, margin: 0 }}>
              {html as ReactNode}
            </Tag>
          </div>
        );
      },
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
        <div style={frameStyle(normalizedBodyStyle(style))}>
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
        style: appearance(["padding", "background", "buttonFill", "buttonTextColor", "radius", "fontSize", "lineHeight", "align"]),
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
        <div style={frameStyle(normalizedBodyStyle(style))}>
          <a
            href={contentUrl(href, { web: true }) ?? "#"}
            onClick={puck.isEditing ? (event) => event.preventDefault() : undefined}
            className={styles.bodyButton}
            style={bodyButtonColors(style)}
          >
            {label}
          </a>
        </div>
      ),
    },
    BodyDivider: {
      label: "Divider",
      fields: {
        name: common.name,
        label: { type: "text", label: "Label" },
        style: appearance(["padding", "background", "borderWidth", "borderColor", "font", "fontStyle", "fontSize", "color"]),
      },
      defaultProps: { name: "Divider", style: { ...defaultBodyStyle } },
      render: ({ style, label }) => {
        const s = normalizedBodyStyle(style);
        const stroke = s.borderColor ?? "#dce5ef";
        const width = Math.max(1, s.borderWidth ?? 1);
        const divider = labeledDivider(label, stroke, width);
        return (
          <div style={frameStyle(s)}>
            {divider ? <div dangerouslySetInnerHTML={{ __html: divider }} /> :
              <hr style={{ border: 0, borderTop: `${width}px solid ${stroke}` }} />}
          </div>
        );
      },
    },
    BodyColumns: {
      label: "Columns",
      fields: {
        name: common.name,
        style: appearance(["padding", "background", "radius", "gap"]),
        columnLayout: { type: "custom", render: () => <></> },
        stackOnMobile: { type: "custom", render: () => <></> },
        left: { type: "slot", allow: [...BODY_TYPES] },
        right: { type: "slot", allow: [...BODY_TYPES] },
        third: { type: "slot", allow: [...BODY_TYPES] },
        fourth: { type: "slot", allow: [...BODY_TYPES] },
      },
      defaultProps: { name: "Columns", style: { ...defaultBodyStyle }, left: [], right: [], third: [], fourth: [] },
      render: function BodyColumns({ style, columnLayout, stackOnMobile, left, right, third, fourth }) {
        const target = useNewsletterBodyTarget();
        const device = useNewsletterColumnDevice();
        const widths = newsletterColumnWidths({ columnLayout });
        const responsive = columnLayout !== undefined || (target === "email" && stackOnMobile !== undefined);
        const web = columnDeviceWidths(columnLayout, widths, [100]);
        const tracks = target === "email"
          ? columnTrackStyles(widths, widths, stackOnMobile === false ? widths : [100])
          : columnTrackStyles(web.desktop, web.tablet, web.mobile);
        return (
          <div style={frameStyle(normalizedBodyStyle(style))}>
            <div className={responsive ? styles.responsiveColumns : styles.columns}
              data-channel={target} data-column-device={device} style={{ ...tracks, gap: style.gap } as CSSProperties}>
              {[left, right, third, fourth].slice(0, widths.length).map((Column, index) =>
                Column ? <Column key={COLUMN_SLOTS[index]} minEmptyHeight={100} /> : null)}
            </div>
          </div>
        );
      },
    },
    BodyContainer: {
      label: "Container",
      fields: {
        name: common.name,
        style: appearance(["padding", "background", "radius", "gradientTo", "gradientAngle", "borderColor", "borderWidth"]),
        content: { type: "slot", allow: [...BODY_TYPES] },
      },
      defaultProps: { name: "Container", style: { ...defaultBodyStyle }, content: [] },
      render: ({ style, content: Content }) => {
        const normalized = normalizedBodyStyle(style);
        return (
          <div style={{
            ...frameStyle(normalized),
            backgroundImage: linearBackground(normalized),
            border: normalized.borderWidth ? `${normalized.borderWidth}px solid ${normalized.borderColor}` : undefined,
          }}>
            <Content minEmptyHeight={100} />
          </div>
        );
      },
    },
  },
};
