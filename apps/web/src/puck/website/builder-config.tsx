"use client";
import { InspectorFields } from "@/components/editor/responsive-inspector";
import type { Config, Fields } from "@puckeditor/core";
import type { ReactNode as Node } from "react";
import { websiteStyle, type WebsiteProps, type WebsiteRoot } from "./model";
import {
  defaultFormTheme,
  defaultInquiryFields,
  defaultProcess,
  defaultProcessSteps,
  normalizeFormTheme,
  safeHex,
  type FormTheme,
} from "./builder-model";
import { CustomHtmlWidget, FormWidget, ProcessWidget, RichTextWidget } from "./builder-widgets";
import { FormFieldsEditor, MultiStepFormField } from "./form-fields-editor";
import {
  FormChipControls,
  FormNavigationControls,
  FormProgressControls,
  FormStepButtonControls,
  FormStepHeadingControls,
} from "./form-style-controls";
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
const colorField = (label: string): Fields<{ value: string }>["value"] => ({
  type: "custom",
  label,
  render: ({ value, onChange }) => (
    <div style={{ display: "flex", gap: 8 }}>
      <input
        aria-label={`${label} picker`}
        type="color"
        value={safeHex(value, "#2370D5")}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        aria-label={label}
        value={value}
        maxLength={32}
        onChange={(event) => onChange(event.target.value)}
        style={{
          width: "100%",
          minWidth: 0,
          border: "1px solid #dce2ec",
          borderRadius: 5,
          padding: 6,
        }}
      />
    </div>
  ),
});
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
const themeFields: Fields<FormTheme> = {
  fieldBackground: colorField("Input background"),
  fieldColor: colorField("Input text"),
  placeholderColor: colorField("Placeholder colour"),
  borderColor: colorField("Input border"),
  focusColor: colorField("Focus colour"),
  labelColor: colorField("Label colour"),
  errorColor: colorField("Error colour"),
  buttonBackground: colorField("Button background"),
  buttonColor: colorField("Button text"),
  buttonHover: colorField("Button hover"),
  fontSize: { type: "number", label: "Input font size", min: 10, max: 28 },
  labelSize: { type: "number", label: "Label font size", min: 10, max: 24 },
  labelWeight: {
    type: "select",
    label: "Label weight",
    options: [
      { label: "Regular", value: 400 },
      { label: "Medium", value: 500 },
      { label: "Semibold", value: 600 },
      { label: "Bold", value: 700 },
    ],
  },
  borderWidth: { type: "number", label: "Input border width", min: 0, max: 4 },
  radius: { type: "number", label: "Input radius", min: 0, max: 40 },
  inputHeight: { type: "number", label: "Input minimum height", min: 32, max: 90 },
  fieldPadding: { type: "number", label: "Input padding", min: 4, max: 30 },
  labelGap: { type: "number", label: "Label spacing", min: 0, max: 24 },
  gap: { type: "number", label: "Field spacing", min: 4, max: 64 },
  buttonSize: { type: "number", label: "Button font size", min: 10, max: 28 },
  buttonRadius: { type: "number", label: "Button radius", min: 0, max: 99 },
  buttonPadding: { type: "number", label: "Button padding", min: 4, max: 40 },
  buttonWidth: {
    type: "select",
    label: "Button width",
    options: [
      { label: "Automatic", value: "auto" },
      { label: "Full width", value: "full" },
    ],
  },
  buttonAlign: {
    type: "select",
    label: "Button alignment",
    options: ["left", "center", "right"].map((value) => ({ label: value, value })),
  },
};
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
    fields: {
      ...common,
      formMode: {
        type: "select",
        label: "Form mode",
        options: [
          { label: "Single step", value: "single-step" },
          { label: "Multi-step", value: "multi-step" },
        ],
      },
      fields: {
        type: "custom",
        key: "single-step-fields",
        label: "Form fields",
        render: ({ value, onChange, readOnly }) => (
          <FormFieldsEditor value={value} onChange={onChange} readOnly={readOnly} />
        ),
      },
      layout: {
        type: "select",
        label: "Form layout",
        options: [
          { label: "Single column", value: "stacked" },
          { label: "Two columns", value: "two-column" },
        ],
      },
      submitLabel: { type: "text", label: "Submit button text" },
      theme: { type: "object", label: "Labels, inputs and button", objectFields: themeFields },
    },
    resolveFields: ({ props }, { fields }) => {
      const resolved = { ...fields };
      const theme = normalizeFormTheme(props.theme);
      if (props.fields?.some((field) => field.type === "multi-select")) {
        resolved.chipStyle = {
          type: "custom",
          label: "Chips",
          render: ({ value, onChange }) => (
            <FormChipControls value={value} onChange={onChange} theme={theme} />
          ),
        };
      }
      if (props.formMode !== "multi-step") {
        return resolved;
      }
      return {
        ...resolved,
        fields: {
          type: "custom",
          key: "multi-step-fields",
          label: "Form steps",
          render: MultiStepFormField,
        },
        submitLabel: { type: "text", label: "Finish button text" },
        stepButtons: {
          type: "custom",
          label: "Step buttons",
          render: ({ value, onChange }) => (
            <FormStepButtonControls value={value} onChange={onChange} />
          ),
        },
        stepButtonStyle: {
          type: "custom",
          label: "Step button styling",
          render: ({ value, onChange }) => (
            <FormNavigationControls value={value} onChange={onChange} theme={theme} />
          ),
        },
        stepProgress: {
          type: "custom",
          label: "Step progress",
          render: ({ value, onChange }) => (
            <FormProgressControls value={value} onChange={onChange} theme={theme} />
          ),
        },
        stepHeading: {
          type: "custom",
          label: "Step headings",
          render: ({ value, onChange }) => (
            <FormStepHeadingControls value={value} onChange={onChange} theme={theme} />
          ),
        },
      };
    },
    renderFields,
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
      html: { type: "richtext", contentEditable: true, options: { heading: false } },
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
