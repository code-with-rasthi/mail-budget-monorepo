"use client";
import { puckColorField as colorField } from "@/components/editor/color-picker";
import { InspectorFields } from "@/components/editor/responsive-inspector";
import type { Config, Fields } from "@puckeditor/core";
import type { ReactNode as Node } from "react";
import { websiteStyle, type WebsiteProps, type WebsiteRoot } from "./model";
import {
  defaultFormTheme,
  defaultInquiryFields,
  defaultProcess,
  defaultProcessSteps,
} from "./builder-model";
import { CustomHtmlWidget, FormWidget, ProcessWidget, RichTextWidget } from "./builder-widgets";
import { WebsiteFormInspector } from "./form-inspector";
const common = {
  name: { type: "text" },
  style: { type: "custom", render: () => <></> },
  anchor: { type: "text", label: "Anchor ID" },
} as const;
const renderFields = ({ fields }: { fields: Partial<Record<string, Node>> }) => (
  <InspectorFields fields={fields} />
);
const bool = [
  { label: "Show", value: true },
  { label: "Hide", value: false },
];

const codeField = (label: string, limit: number): Fields<{ value: string }>["value"] => ({
  type: "custom",
  label,
  render: ({ value, onChange }) => (
    <textarea
      aria-label={label}
      value={value}
      maxLength={limit}
      onChange={(event) => onChange(event.target.value)}
      spellCheck={false}
      style={{
        width: "100%",
        minHeight: 200,
        padding: 10,
        border: "1px solid #dce2ec",
        borderRadius: 6,
        font: "12px/1.6 monospace",
        resize: "vertical",
      }}
    />
  ),
});
export const builderComponents: Pick<
  Config<WebsiteProps, WebsiteRoot>["components"],
  "ProcessSteps" | "Form" | "CustomHtml" | "RichText"
> = {
  ProcessSteps: {
    label: "Steps",
    fields: {
      ...common,
      steps: {
        type: "array",
        label: "Steps",
        min: 0,
        max: 12,
        getItemSummary: (item) => item.title || "Step",
        defaultItemProps: { title: "New step", description: "Describe this step.", icon: "number" },
        arrayFields: {
          title: { type: "text" },
          description: { type: "textarea" },
          icon: {
            type: "select",
            options: ["message", "design", "launch", "number"].map((value) => ({
              label: value,
              value,
            })),
          },
        },
      },
      options: {
        type: "object",
        label: "Process appearance",
        objectFields: {
          variant: {
            type: "select",
            options: [
              { label: "Horizontal", value: "horizontal" },
              { label: "Timeline", value: "vertical" },
            ],
          },
          lineColor: colorField("Connector colour"),
          lineWidth: { type: "number", label: "Connector thickness", min: 0, max: 6 },
          markerColor: colorField("Marker background"),
          iconColor: colorField("Marker text / icon"),
          markerSize: { type: "number", label: "Marker size", min: 24, max: 72 },
          showIcons: { type: "radio", label: "Step icons", options: bool },
        },
      },
    },
    renderFields,
    defaultProps: {
      name: "Process steps",
      style: websiteStyle("ProcessSteps", { fontSize: 17, lineHeight: 1.4 }),
      steps: structuredClone(defaultProcessSteps),
      options: { ...defaultProcess },
    },
    render: (props) => <ProcessWidget {...props} />,
  },
  Form: {
    label: "Form",
    fields: { ...common, layout: common.style, theme: common.style, fields: common.style, submitLabel: { type: "text" } },
    renderFields: () => <WebsiteFormInspector />,
    defaultProps: {
      name: "Inquiry form",
      style: websiteStyle("Form", { maxWidth: 520, align: "center" }),
      formMode: "single-step",
      fields: structuredClone(defaultInquiryFields),
      layout: "stacked",
      submitLabel: "Send my request",
      theme: { ...defaultFormTheme },
    },
    render: (props) => <FormWidget {...props} />,
  },
  CustomHtml: {
    label: "Custom HTML",
    fields: {
      ...common,
      html: codeField("HTML markup", 100000),
      css: codeField("Isolated CSS", 30000),
      frameHeight: { type: "number", label: "Desktop frame height (px)", min: 100, max: 2000 },
      mobileHeight: { type: "number", label: "Phone frame height (px)", min: 100, max: 3000 },
    },
    renderFields: ({ fields }) => (
      <>
        {renderFields({ fields })}
        <p style={{ fontSize: 12, color: "#71839d", lineHeight: 1.6 }}>
          HTML, CSS and SVG render inside an isolated frame. Scripts and form submissions are
          disabled. Adjust the frame heights for your content.
        </p>
      </>
    ),
    defaultProps: {
      name: "Custom HTML",
      style: websiteStyle("CustomHtml"),
      html: "<p>Your custom HTML goes here.</p>",
      css: "body { padding: 16px; }",
      frameHeight: 350,
      mobileHeight: 700,
    },
    render: (props) => <CustomHtmlWidget {...props} />,
  },
  RichText: {
    label: "Formatted text",
    inline: true,
    fields: {
      ...common,
      html: { type: "custom", render: () => <></> },
      accentColor: colorField("Bold / highlight colour"),
    },
    renderFields,
    defaultProps: {
      name: "Formatted text",
      style: websiteStyle("RichText", { fontSize: 20, lineHeight: 1.5 }),
      html: "<p>Write your message and <strong>highlight key words</strong>.</p>",
      accentColor: "#2370D5",
    },
    render: (props) => <RichTextWidget {...props} />,
  },
};
