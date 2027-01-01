"use client";
import { puckColorField } from "../components/editor/editor-slots";
import { FontPicker } from "../components/editor/font-picker";
import { LinkPicker } from "../components/editor/link-picker";
import { useSiteAppearanceInspector } from "../components/editor/site-appearance-context";
import type { CSSProperties } from "react";
import type { Config, Fields } from "@puckeditor/core";
import type { BodyHeadingLevel, BodyProps, BodyStyle } from "./model";
import { BODY_FONTS, BODY_TYPES, bodyHeadingLevel, defaultBodyHeadingStyle, defaultBodyStyle } from "./model";
import { HEADING_LEVEL_OPTIONS } from "../puck/shared/heading-levels";
import { bodyButtonCss, bodyButtonFont, bodyButtonStyle, bodyFont, linearBackground, contentUrl, contentImageUrl, normalizedBodyStyle, normalizedBodyDividerStyle, renderBodyVideo } from "./render";
import { DividerRule } from "../components/editor/divider-rule";
import { paddingStyles } from "../puck/shared/padding";
import { NEW_EMAIL_BUTTON } from "../puck/shared/button-presets";
import { EditorImage } from "../components/editor/editor-image-view";
import { DEFAULT_EMAIL_IMAGE } from "../puck/newsletter/render";
import styles from "./content.module.css";
import { InlineCopy } from "../components/editor/inline-copy-view";
import { NewsletterBodyCanvas, useNewsletterBodyTarget, useNewsletterColumnDevice } from "./canvas";
import type { EditorBlockOption } from "../components/editor/editor-model";
import { COLUMN_SLOTS, columnDeviceWidths, columnTrackStyles } from "../puck/shared/columns";
import { newsletterColumnWidths } from "./columns";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import { emailBodyFont } from "../puck/newsletter/email-appearance";
import { resolvePaletteColor, resolvePalettePaint } from "../puck/shared/palette";
import { postImageStyle } from "./post-image-style";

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
    font: { type: "custom", label: "Font family", render: ({ value, onChange, readOnly }) =>
      <FontPicker value={value ?? ""} fonts={BODY_FONTS} disabled={readOnly} defaultOption={{ value: "", label: "Inherit" }}
        onChange={(font) => onChange(BODY_FONTS.find((family) => family === font))} /> },
    fontWeight: { type: "radio", label: "Font weight", options: [
      { label: "Regular", value: 400 }, { label: "Bold", value: 700 },
    ] },
    fontStyle: { type: "select", label: "Font style", options: [
      { label: "Regular", value: "normal" }, { label: "Italic", value: "italic" },
    ] },
    lineHeight: { type: "number", label: "Line height", min: 1, max: 3, step: 0.1 },
    color: puckColorField("Text color"),
    background: puckColorField("Background color", true),
    gradientTo: puckColorField("Gradient end color"),
    gradientAngle: { type: "number", label: "Angle", min: 0, max: 360 },
    borderColor: puckColorField("Border color"),
    borderWidth: { type: "number", label: "Border width", min: 0, max: 8 },
    padding: { type: "number", label: "Padding (px)", min: 0, max: 80 },
    radius: { type: "number", label: "Corners (px)", min: 0, max: 40 },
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
function frameStyle(s: BodyStyle, fontFamily = bodyFont(s.font)): CSSProperties {
  return {
    ...paddingStyles(s),
    backgroundColor: s.background,
    color: s.color,
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    textAlign: s.align,
    borderRadius: s.radius,
    fontFamily,
    fontStyle: s.fontStyle,
  };
}
function useBodyStyle(value: Partial<BodyStyle>, heading?: BodyHeadingLevel) {
  return useResolvedBodyStyle(normalizedBodyStyle(value, heading), heading ? "BodyHeading" : "BodyText");
}
function useResolvedBodyStyle(value: BodyStyle, type: keyof BodyProps) {
  const emailAppearance = useEmailAppearance();
  const siteAppearance = useSiteAppearanceInspector();
  const appearance = emailAppearance ?? siteAppearance ?? undefined;
  const style = resolvePalettePaint(value, appearance);
  const font = emailBodyFont(style.font, emailAppearance, type, true);
  return { style, css: frameStyle(style, font), appearance };
}
const canvasField = { type: "custom" as const, render: () => <></> };
function Video({ style, url, thumbnail, title, editing }: BodyProps["BodyVideo"] & { editing: boolean }) {
  const target = useNewsletterBodyTarget();
  const surface = useBodyStyle(style);
  const html = renderBodyVideo({ url, thumbnail, title }, target, surface.style.radius, 552, undefined, true);
  return (
    <div style={surface.css} onClick={editing && target === "email" ? (event) => event.preventDefault() : undefined}>
      {html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <p>Add a YouTube URL</p>}
    </div>
  );
}

export const bodyConfig: Config<BodyProps> = {
  root: {
    defaultProps: {},
    fields: {},
    render: function BodyRoot({ children }) {
      const appearance = useEmailAppearance();
      return (
        <NewsletterBodyCanvas>
          <div className={styles.body} style={appearance ? { "--email-link-color": resolvePaletteColor("#2370d5", appearance) } as CSSProperties : undefined}>{children}</div>
        </NewsletterBodyCanvas>
      );
    },
  },
  components: {
    BodyText: {
      label: "Text",
      fields: {
        ...common,
        style: textAppearance,
        html: canvasField,
      },
      defaultProps: {
        name: "Text",
        style: { ...defaultBodyStyle },
        html: "<p>Start writing your story…</p>",
      },
      render: function BodyText({ id, puck, style, html }) {
        const surface = useBodyStyle(style);
        return <div style={surface.css}>
          <InlineCopy id={id} editing={puck.isEditing} html={html} />
        </div>;
      },
    },
    BodyList: {
      label: "Bulleted list",
      fields: { ...common, style: textAppearance, html: canvasField },
      defaultProps: {
        name: "Bulleted list",
        style: { ...defaultBodyStyle },
        html: "<ul><li><p>List item</p></li></ul>",
      },
      render: function BodyList({ id, puck, style, html }) {
        const surface = useBodyStyle(style);
        return <div style={surface.css}>
          <InlineCopy id={id} editing={puck.isEditing} html={html} />
        </div>;
      },
    },
    BodyHeading: {
      label: "Heading",
      fields: {
        ...common,
        style: { ...headingAppearance, objectFields: { ...headingAppearance.objectFields, fontSize: fontSizeField } },
        html: canvasField,
        level: {
          type: "select",
          options: HEADING_LEVEL_OPTIONS,
        },
      },
      defaultProps: {
        name: "Heading",
        style: { ...defaultBodyHeadingStyle },
        html: "A new idea",
        level: "h2",
      },
      render: function BodyHeading({ id, puck, style, html, level }) {
        const Tag = bodyHeadingLevel(level);
        const surface = useBodyStyle(style, Tag);
        return (
          <div style={surface.css}>
            <InlineCopy id={id} editing={puck.isEditing} as={Tag} html={html}
              style={{ fontSize: "inherit", lineHeight: "inherit", fontWeight: surface.style.fontWeight, margin: 0 }} />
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
      render: function BodyImage({ id, style, src, alt, href, emailWidth, webFrame, puck }) {
        const surface = useBodyStyle(style);
        const target = useNewsletterBodyTarget();
        const device = useNewsletterColumnDevice();
        const url = contentImageUrl(src, { web: true, allowLocal: true });
        const link = contentUrl(href, { web: true });
        const imageStyle = postImageStyle({ emailWidth, webFrame }, surface.style, target, device);
        const picture = <EditorImage id={id} editing={puck.isEditing} src={url} alt={alt}
          style={imageStyle} fallback={<p>Choose an image URL</p>} />;
        const border = surface.style.borderWidth ? `${surface.style.borderWidth}px solid ${surface.style.borderColor}` : undefined;
        return <div style={{ ...surface.css, border }}>
          {url && link ? <a href={link} onClick={(event) => { if (puck.isEditing) event.preventDefault(); }}>{picture}</a> : picture}
        </div>;
      },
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
        style: appearance(["padding", "background", "align"]),
        label: { type: "text" },
        href: { type: "custom", label: "Link", render: ({ value, onChange, readOnly }) =>
          <LinkPicker label="Link" disabled={readOnly} value={{ href: value }} onSave={({ href }) => onChange(href)} /> },
      },
      defaultProps: {
        name: "Button",
        style: { ...defaultBodyStyle, button: { ...NEW_EMAIL_BUTTON } },
        label: "Read more",
        href: "",
      },
      render: function BodyButton({ style, label, href, puck }) {
        const surface = useBodyStyle(style);
        const button = resolvePalettePaint(bodyButtonStyle({ style, label, href }), surface.appearance);
        return <div style={surface.css}>
          <a
            href={contentUrl(href, { web: true }) ?? "#"}
            onClick={puck.isEditing ? (event) => event.preventDefault() : undefined}
            className={styles.bodyButton}
            style={bodyButtonCss(button, bodyButtonFont(button, "inherit", true))}
          >
            {label}
          </a>
        </div>;
      },
    },
    BodyDivider: {
      label: "Divider",
      fields: {
        name: common.name,
        label: { type: "text", label: "Label" },
        style: appearance(["padding", "background", "borderWidth", "borderColor", "font", "fontStyle", "fontWeight", "fontSize", "color"]),
      },
      defaultProps: { name: "Divider", style: { ...defaultBodyStyle } },
      render: function BodyDivider({ style, label }) {
        const { style: s, css } = useResolvedBodyStyle(normalizedBodyDividerStyle(style), "BodyDivider");
        return <DividerRule label={label} value={s} style={{ ...css, fontWeight: s.fontWeight }} />;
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
        const surface = useBodyStyle(style);
        const widths = newsletterColumnWidths({ columnLayout });
        const responsive = columnLayout !== undefined || (target === "email" && stackOnMobile !== undefined);
        const web = columnDeviceWidths(columnLayout, widths, [100]);
        const tracks = target === "email"
          ? columnTrackStyles(widths, widths, stackOnMobile === false ? widths : [100])
          : columnTrackStyles(web.desktop, web.tablet, web.mobile);
        return (
          <div style={surface.css}>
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
      render: function BodyContainer({ style, content: Content }) {
        const { style: normalized, css } = useBodyStyle(style);
        return (
          <div style={{
            ...css,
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
