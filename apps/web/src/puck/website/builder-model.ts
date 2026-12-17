import { validTestimonials } from "./testimonials-model.ts";
export type ProcessStep = {
  title: string;
  description: string;
  icon: "message" | "design" | "launch" | "number";
};
export type ProcessOptions = {
  variant: "horizontal" | "vertical";
  lineColor: string;
  lineWidth: number;
  markerColor: string;
  iconColor: string;
  markerSize: number;
  showIcons: boolean;
};
export const defaultProcessSteps: ProcessStep[] = [
  {
    title: "Tell us about your newsletter",
    description:
      "Share your topic, audience and the style you like. A short brief and a few examples are all we need to get started.",
    icon: "message",
  },
  {
    title: "We design and refine",
    description:
      "You get concepts to react to, then we adjust the details together until it feels right.",
    icon: "design",
  },
  {
    title: "Launch and support",
    description:
      "We hand over everything ready to use and help you get started with your refreshed newsletter.",
    icon: "launch",
  },
];
export const defaultProcess: ProcessOptions = {
  variant: "horizontal",
  lineColor: "#B7D4FF",
  lineWidth: 2,
  markerColor: "#FFFFFF",
  iconColor: "#2370D5",
  markerSize: 42,
  showIcons: true,
};
export const safeHex = (value: unknown, fallback: string) =>
  typeof value === "string" && /^#[a-f\d]{6}$/i.test(value) ? value : fallback;
export const bounded = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
export function normalizeProcess(value: Partial<ProcessOptions> = {}): ProcessOptions {
  return {
    // Older saved curved variants render as Horizontal without requiring a draft reset.
    variant: value.variant === "vertical" ? "vertical" : "horizontal",
    lineColor: safeHex(value.lineColor, defaultProcess.lineColor),
    markerColor: safeHex(value.markerColor, defaultProcess.markerColor),
    iconColor: safeHex(value.iconColor, defaultProcess.iconColor),
    lineWidth: bounded(value.lineWidth, 2, 0, 6),
    markerSize: bounded(value.markerSize, 42, 24, 72),
    showIcons: value.showIcons !== false,
  };
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export function validProcessSteps(value: unknown): value is ProcessStep[] {
  return (
    Array.isArray(value) &&
    value.length <= 12 &&
    value.every(
      (step) =>
        object(step) &&
        typeof step.title === "string" &&
        step.title.length <= 200 &&
        typeof step.description === "string" &&
        step.description.length <= 2000 &&
        ["message", "design", "launch", "number"].includes(String(step.icon)),
    )
  );
}

export const FORM_TYPES = [
  "text",
  "email",
  "tel",
  "url",
  "textarea",
  "select",
  "checkbox",
] as const;
export type FormField = {
  id: string;
  type: (typeof FORM_TYPES)[number];
  label: string;
  placeholder: string;
  required: boolean;
  width: "full" | "half";
  options: string[];
};
export type FormTheme = {
  fieldBackground: string;
  fieldColor: string;
  placeholderColor: string;
  borderColor: string;
  focusColor: string;
  labelColor: string;
  errorColor: string;
  buttonBackground: string;
  buttonColor: string;
  buttonHover: string;
  fontSize: number;
  labelSize: number;
  labelWeight: number;
  borderWidth: number;
  radius: number;
  inputHeight: number;
  fieldPadding: number;
  labelGap: number;
  gap: number;
  buttonSize: number;
  buttonRadius: number;
  buttonPadding: number;
  buttonWidth: "auto" | "full";
  buttonAlign: "left" | "center" | "right";
};
export const defaultFormTheme: FormTheme = {
  fieldBackground: "#FFFFFF",
  fieldColor: "#102B50",
  placeholderColor: "#94A3B8",
  borderColor: "#DEE5ED",
  focusColor: "#2370D5",
  labelColor: "#102B50",
  errorColor: "#B42318",
  buttonBackground: "#2370D5",
  buttonColor: "#FFFFFF",
  buttonHover: "#195AB7",
  fontSize: 14,
  labelSize: 12,
  labelWeight: 600,
  borderWidth: 1,
  radius: 6,
  inputHeight: 44,
  fieldPadding: 12,
  labelGap: 7,
  gap: 20,
  buttonSize: 13,
  buttonRadius: 99,
  buttonPadding: 14,
  buttonWidth: "auto",
  buttonAlign: "left",
};
export function normalizeFormTheme(source: Partial<FormTheme> = {}): FormTheme {
  const next = { ...defaultFormTheme };
  for (const key of [
    "fieldBackground",
    "fieldColor",
    "placeholderColor",
    "borderColor",
    "focusColor",
    "labelColor",
    "errorColor",
    "buttonBackground",
    "buttonColor",
    "buttonHover",
  ] as const)
    next[key] = safeHex(source[key], defaultFormTheme[key]);
  const limits = {
    fontSize: [10, 28],
    labelSize: [10, 24],
    labelWeight: [400, 700],
    borderWidth: [0, 4],
    radius: [0, 40],
    inputHeight: [32, 90],
    fieldPadding: [4, 30],
    labelGap: [0, 24],
    gap: [4, 64],
    buttonSize: [10, 28],
    buttonRadius: [0, 99],
    buttonPadding: [4, 40],
  } as const;
  for (const key of Object.keys(limits) as (keyof typeof limits)[])
    next[key] = bounded(source[key], defaultFormTheme[key], limits[key][0], limits[key][1]);
  next.buttonWidth = source.buttonWidth === "full" ? "full" : "auto";
  next.buttonAlign = ["left", "center", "right"].includes(source.buttonAlign ?? "")
    ? source.buttonAlign!
    : "left";
  return next;
}
export const defaultInquiryFields: FormField[] = [
  {
    id: "full-name",
    type: "text",
    label: "Full name",
    placeholder: "Your name",
    required: true,
    width: "full",
    options: [],
  },
  {
    id: "email",
    type: "email",
    label: "Email",
    placeholder: "Email address",
    required: true,
    width: "full",
    options: [],
  },
  {
    id: "service",
    type: "select",
    label: "What do you need?",
    placeholder: "Choose a service",
    required: true,
    width: "full",
    options: ["Website", "Email template", "Thumbnails and covers", "Other"],
  },
  {
    id: "message",
    type: "textarea",
    label: "Tell us about your newsletter",
    placeholder: "I need a website for my newsletter…",
    required: false,
    width: "full",
    options: [],
  },
];
export function validFormFields(value: unknown): value is FormField[] {
  if (!Array.isArray(value) || value.length > 30) return false;
  const ids = new Set<string>();
  return value.every((field) => {
    if (
      !object(field) ||
      typeof field.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(field.id) ||
      ids.has(field.id)
    )
      return false;
    ids.add(field.id);
    return (
      FORM_TYPES.includes(field.type as FormField["type"]) &&
      typeof field.label === "string" &&
      field.label.length <= 120 &&
      typeof field.placeholder === "string" &&
      field.placeholder.length <= 300 &&
      typeof field.required === "boolean" &&
      ["full", "half"].includes(String(field.width)) &&
      Array.isArray(field.options) &&
      field.options.length <= 30 &&
      field.options.every((option) => typeof option === "string" && option.length <= 150)
    );
  });
}
export function validateInquiry(fields: FormField[], values: Record<string, string | boolean>) {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.id];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (field.required && (field.type === "checkbox" ? raw !== true : !value))
      errors[field.id] = `${field.label || "This field"} is required.`;
    else if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      errors[field.id] = "Enter a valid email address.";
    else if (value && field.type === "url") {
      try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol) || !url.hostname) throw new Error();
      } catch {
        errors[field.id] = "Enter a complete http:// or https:// URL.";
      }
    } else if (value && field.type === "select" && !field.options.includes(value))
      errors[field.id] = "Choose one of the available options.";
    if (value.length > 5000) errors[field.id] = "Keep this response under 5,000 characters.";
  }
  return errors;
}
/** This document always runs in an opaque-origin, script-disabled sandboxed iframe. */
export function customHtmlDocument(html: string, css: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src https: http: data:; font-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"><style>html{color-scheme:light}body{margin:0;font-family:Arial,sans-serif;color:#102b50}*{box-sizing:border-box}${css.slice(0, 30000)}</style></head><body>${html.slice(0, 100000)}</body></html>`;
}
export function validBuilderProps(type: string, props: Record<string, unknown>): boolean {
  if (type === "Button")
    return (
      (props.pageId === undefined ||
        (typeof props.pageId === "string" && props.pageId.length <= 200)) &&
      (props.newTab === undefined || typeof props.newTab === "boolean")
    );
  if (type === "Testimonials")
    return validTestimonials(props.items) && object(props.theme) && object(props.settings);
  if (type === "TeamCarousel")
    return (
      Array.isArray(props.items) &&
      props.items.length <= 30 &&
      props.items.every(
        (item) =>
          object(item) &&
          typeof item.name === "string" && item.name.length <= 120 &&
          typeof item.role === "string" && item.role.length <= 160 &&
          typeof item.image === "string" && item.image.length <= 2048,
      ) &&
      typeof props.startingMember === "number" &&
      Number.isInteger(props.startingMember) &&
      props.startingMember >= 1 &&
      props.startingMember <= 30
    );
  if (type === "ProcessSteps") return validProcessSteps(props.steps) && object(props.options);
  if (type === "Form")
    return (
      validFormFields(props.fields) &&
      ["stacked", "two-column"].includes(String(props.layout)) &&
      object(props.theme) &&
      typeof props.submitLabel === "string" &&
      props.submitLabel.length <= 120
    );
  if (type === "RichText")
    return (
      typeof props.html === "string" &&
      props.html.length <= 100000 &&
      typeof props.accentColor === "string" &&
      props.accentColor.length <= 32
    );
  if (type === "CustomHtml")
    return (
      typeof props.html === "string" &&
      props.html.length <= 100000 &&
      typeof props.css === "string" &&
      props.css.length <= 30000 &&
      typeof props.frameHeight === "number" &&
      Number.isFinite(props.frameHeight) &&
      typeof props.mobileHeight === "number" &&
      Number.isFinite(props.mobileHeight)
    );
  return true;
}
