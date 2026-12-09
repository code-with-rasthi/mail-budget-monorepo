"use client";
import { useState, type CSSProperties, type ComponentProps } from "react";
import { BlockFrame } from "./widgets";
import { useWebsiteEnvironment } from "./environment";
import { renderRichText } from "../../content/render";
import {
  customHtmlDocument,
  normalizeFormTheme,
  normalizeProcess,
  processPath,
  safeHex,
  bounded,
  validateInquiry,
  FORM_TYPES,
  type FormField,
  type FormTheme,
  type ProcessOptions,
  type ProcessStep,
} from "./builder-model";
import styles from "./builder-widgets.module.css";
type Frame = Omit<ComponentProps<typeof BlockFrame>, "children">;

export function ProcessWidget({
  steps,
  options,
  ...props
}: Frame & { steps: ProcessStep[]; options: ProcessOptions }) {
  const value = normalizeProcess(options);
  return (
    <BlockFrame {...props}>
      <div
        className={styles.process}
        data-variant={value.variant}
        style={
          {
            "--step-count": Math.max(1, steps.length),
            "--connector": value.lineColor,
            "--line-width": `${value.lineWidth}px`,
            "--marker-bg": value.markerColor,
            "--marker-color": value.iconColor,
            "--marker-size": `${value.markerSize}px`,
          } as CSSProperties
        }
      >
        {value.variant !== "vertical" && (
          <svg
            className={styles.connector}
            viewBox="0 0 100 140"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d={processPath(steps.length, value.variant === "wave")}
              fill="none"
              stroke={value.lineColor}
              strokeWidth={value.lineWidth}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        <ol className={styles.steps}>
          {steps.map((step, index) => (
            <li
              key={index}
              className={styles.step}
              data-low={(value.variant === "wave" && index % 2 === 1) || undefined}
            >
              <span className={styles.marker} aria-hidden="true">
                {value.showIcons && step.icon !== "number" ? (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    aria-hidden="true"
                  >
                    {step.icon === "message" ? (
                      <>
                        <path d="M4 4h16v12H9l-5 4V4Z" />
                        <path d="M8 8h8M8 12h5" />
                      </>
                    ) : step.icon === "design" ? (
                      <>
                        <path d="m6 18 3-7L18 2l4 4-9 9-7 3ZM9 11l4 4M3 22h18" />
                      </>
                    ) : (
                      <>
                        <path d="M4 20h16M7 17v-5h3v5M14 17V7h3v10M10 5l3-3 3 3" />
                      </>
                    )}
                  </svg>
                ) : (
                  index + 1
                )}
              </span>
              {value.showNumbers && (
                <span className={styles.ghostNumber} aria-hidden="true">
                  {index + 1}
                </span>
              )}
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </li>
          ))}
        </ol>
        {!steps.length && <p>Add a process step in Content.</p>}
      </div>
    </BlockFrame>
  );
}
export function FormWidget({
  fields,
  layout,
  theme,
  submitLabel,
  ...props
}: Frame & {
  fields: FormField[];
  layout: "stacked" | "two-column";
  theme: FormTheme;
  submitLabel: string;
}) {
  const { editing } = useWebsiteEnvironment();
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const t = normalizeFormTheme(theme);
  const variables = Object.fromEntries(
    Object.entries(t)
      .filter(([, value]) => typeof value !== "string" || /^#/.test(value))
      .map(([key, value]) => [
        `--form-${key}`,
        typeof value === "number" && key !== "labelWeight" ? `${value}px` : value,
      ]),
  );
  const change = (id: string, value: string | boolean) => {
    setValues((current) => ({ ...current, [id]: value }));
    setErrors((current) => ({ ...current, [id]: "" }));
    setMessage("");
  };
  return (
    <BlockFrame {...props}>
      <form
        noValidate
        className={styles.form}
        data-layout={layout}
        style={
          {
            ...variables,
            "--button-width": t.buttonWidth === "full" ? "100%" : "auto",
            "--button-align":
              t.buttonAlign === "center"
                ? "center"
                : t.buttonAlign === "right"
                  ? "flex-end"
                  : "flex-start",
          } as CSSProperties
        }
        onSubmit={(event) => {
          event.preventDefault();
          if (editing) return;
          const issues = validateInquiry(fields, values);
          setErrors(issues);
          if (!fields.length) {
            setMessage("Add a form field before testing this form.");
            return;
          }
          if (Object.keys(issues).length) {
            setMessage("Please check the highlighted fields.");
            event.currentTarget
              .querySelector<HTMLElement>(`[name="${Object.keys(issues)[0]}"]`)
              ?.focus();
            return;
          }
          setMessage(
            "Demo only — your request was validated, but it was not sent or saved. Backend delivery will be connected later.",
          );
        }}
      >
        <div className={styles.formGrid}>
          {fields.map((field) => {
            const domId = `${props.id}-${field.id}`;
            const common = {
              id: domId,
              name: field.id,
              required: field.required,
              disabled: editing,
              "aria-invalid": !!errors[field.id],
              "aria-describedby": errors[field.id] ? `${domId}-error` : undefined,
            };
            const value = typeof values[field.id] === "string" ? (values[field.id] as string) : "";
            return (
              <div key={field.id} className={styles.field} data-width={field.width}>
                {field.type !== "checkbox" && (
                  <label htmlFor={domId}>
                    {field.label || "Field"}
                    {field.required && <span aria-hidden="true"> *</span>}
                  </label>
                )}
                {field.type === "textarea" ? (
                  <textarea
                    {...common}
                    value={value}
                    placeholder={field.placeholder}
                    maxLength={5000}
                    onChange={(event) => change(field.id, event.target.value)}
                  />
                ) : field.type === "select" ? (
                  <select
                    {...common}
                    value={value}
                    onChange={(event) => change(field.id, event.target.value)}
                  >
                    <option value="">{field.placeholder || "Choose an option"}</option>
                    {field.options.filter(Boolean).map((option, index) => (
                      <option key={index} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : field.type === "checkbox" ? (
                  <label className={styles.check}>
                    <input
                      {...common}
                      type="checkbox"
                      checked={values[field.id] === true}
                      onChange={(event) => change(field.id, event.target.checked)}
                    />
                    <span>
                      {field.label || "Option"}
                      {field.required && " *"}
                    </span>
                  </label>
                ) : (
                  <input
                    {...common}
                    type={field.type}
                    value={value}
                    placeholder={field.placeholder}
                    maxLength={5000}
                    onChange={(event) => change(field.id, event.target.value)}
                  />
                )}
                {errors[field.id] && (
                  <small id={`${domId}-error`} className={styles.error}>
                    {errors[field.id]}
                  </small>
                )}
              </div>
            );
          })}
        </div>
        {!fields.length && <p>Add fields in Content to build your form.</p>}
        <button className={styles.submit} type="submit" disabled={editing}>
          {submitLabel || "Send request"}
        </button>
        {message && (
          <p role="status" className={styles.response}>
            {message}
          </p>
        )}
      </form>
    </BlockFrame>
  );
}
export function CustomHtmlWidget({
  html,
  css,
  frameHeight,
  mobileHeight,
  ...props
}: Frame & { html: string; css: string; frameHeight: number; mobileHeight: number }) {
  const { editing } = useWebsiteEnvironment();
  return (
    <BlockFrame {...props}>
      <iframe
        title={`${props.name} — isolated HTML preview`}
        className={styles.htmlFrame}
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={customHtmlDocument(html, css)}
        style={
          {
            "--html-height": `${bounded(frameHeight, 350, 100, 2000)}px`,
            "--html-mobile-height": `${bounded(mobileHeight, 700, 100, 3000)}px`,
            pointerEvents: editing ? "none" : "auto",
          } as CSSProperties
        }
      />
    </BlockFrame>
  );
}
export function RichTextWidget({
  html,
  accentColor,
  ...props
}: Frame & { html: unknown; accentColor: string }) {
  return (
    <BlockFrame {...props}>
      <div
        className={styles.richText}
        style={{ "--text-accent": safeHex(accentColor, "#2370D5") } as CSSProperties}
      >
        {typeof html === "string" ? (
          <div dangerouslySetInnerHTML={{ __html: renderRichText(html) }} />
        ) : (
          (html as React.ReactNode)
        )}
      </div>
    </BlockFrame>
  );
}
export function FormFieldsEditor({
  value = [],
  onChange,
}: {
  value: FormField[];
  onChange: (value: FormField[]) => void;
}) {
  const patch = (index: number, next: Partial<FormField>) =>
    onChange(value.map((field, position) => (position === index ? { ...field, ...next } : field)));
  return (
    <div className={styles.fieldEditor}>
      <p>Add, reorder or duplicate fields. Labels marked required are checked in preview.</p>
      {value.map((field, index) => (
        <fieldset key={field.id}>
          <legend>{field.label || `Field ${index + 1}`}</legend>
          <div className={styles.fieldActions}>
            <button
              type="button"
              disabled={index === 0}
              aria-label={`Move ${field.label} up`}
              onClick={() => {
                const next = [...value];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                onChange(next);
              }}
            >
              ↑
            </button>
            <button
              type="button"
              disabled={index === value.length - 1}
              aria-label={`Move ${field.label} down`}
              onClick={() => {
                const next = [...value];
                [next[index + 1], next[index]] = [next[index], next[index + 1]];
                onChange(next);
              }}
            >
              ↓
            </button>
            <button
              type="button"
              disabled={value.length >= 30}
              onClick={() =>
                onChange([
                  ...value.slice(0, index + 1),
                  {
                    ...structuredClone(field),
                    id: `field-${crypto.randomUUID()}`,
                    label: `${field.label} copy`.slice(0, 120),
                  },
                  ...value.slice(index + 1),
                ])
              }
            >
              Duplicate field
            </button>
            <button
              type="button"
              onClick={() => onChange(value.filter((_, position) => position !== index))}
            >
              Remove field
            </button>
          </div>
          <label>
            Field type
            <select
              value={field.type}
              onChange={(event) =>
                patch(index, {
                  type: event.target.value as FormField["type"],
                  options:
                    event.target.value === "select" && !field.options.length
                      ? ["Option 1", "Option 2"]
                      : field.options,
                })
              }
            >
              {FORM_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label>
            Label
            <input
              value={field.label}
              maxLength={120}
              onChange={(event) => patch(index, { label: event.target.value })}
            />
          </label>
          {field.type !== "checkbox" && (
            <label>
              Placeholder
              <input
                value={field.placeholder}
                maxLength={300}
                onChange={(event) => patch(index, { placeholder: event.target.value })}
              />
            </label>
          )}
          <label>
            Width in two-column layout
            <select
              value={field.width}
              onChange={(event) =>
                patch(index, { width: event.target.value as FormField["width"] })
              }
            >
              <option value="full">Full width</option>
              <option value="half">Half width</option>
            </select>
          </label>
          {field.type === "select" && (
            <label>
              Options (one per line)
              <textarea
                value={field.options.join("\n")}
                onChange={(event) =>
                  patch(index, {
                    options: event.target.value
                      .split("\n")
                      .slice(0, 30)
                      .map((option) => option.slice(0, 150)),
                  })
                }
              />
            </label>
          )}
          <label className={styles.required}>
            <input
              type="checkbox"
              checked={field.required}
              onChange={(event) => patch(index, { required: event.target.checked })}
            />
            Required
          </label>
        </fieldset>
      ))}
      <button
        type="button"
        disabled={value.length >= 30}
        onClick={() =>
          onChange([
            ...value,
            {
              id: `field-${crypto.randomUUID()}`,
              type: "text",
              label: "New field",
              placeholder: "",
              required: false,
              width: "full",
              options: [],
            },
          ])
        }
      >
        ＋ Add field
      </button>
      <small>
        Responses stay in this preview session. Files and multi-step forms will follow backend
        integration.
      </small>
    </div>
  );
}
