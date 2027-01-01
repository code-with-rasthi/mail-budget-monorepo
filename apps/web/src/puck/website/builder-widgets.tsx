"use client";
import { useEffect, useRef, useState, type CSSProperties, type ComponentProps } from "react";
import { ApiError } from "@/lib/api";
import { submissionKey, submitSiteForm } from "@/lib/site-forms";
import { submitSubscriberOnboarding } from "@/lib/subscriber-onboarding";
import { formCompletionResult, type FormCompletion } from "./form-completion";
import { buttonHoverPresentation, type ButtonHoverStyle } from "./button-style";
import { BlockFrame } from "./widgets";
import { useSiteAppearance, useWebsiteEnvironment } from "./environment";
import { resolveSitePaint, SITE_FONTS, siteFontStack, type SiteFont } from "./site-appearance";
import { paddingShorthand } from "../shared/padding";
import { InlineCopy } from "../../components/editor/inline-copy-view";
import {
  customHtmlDocument,
  formButtonPadding,
  normalizeFormTheme,
  normalizeProcess,
  safeHex,
  bounded,
  defaultFormSteps,
  groupFormFields,
  validateInquiry,
  type FormField,
  type FormMode,
  type FormStep,
  type FormTheme,
  type FormValue,
  type ProcessOptions,
  type ProcessStep,
} from "./builder-model";
import {
  FormChips,
  FormProgressIndicator,
  FormStepButton,
  FormStepIntro,
} from "./form-appearance-widgets";
import {
  normalizeFormChips,
  normalizeFormNavigation,
  normalizeFormProgress,
  normalizeFormStepHeading,
  type FormAppearance,
} from "./form-appearance";
import styles from "./builder-widgets.module.css";
import websiteStyles from "./website-blocks.module.css";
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
        <ol className={styles.steps}>
          {steps.map((step, index) => (
            <li key={index} className={styles.step}>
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
  formMode,
  formSteps = defaultFormSteps,
  chipStyle,
  stepButtons,
  stepButtonStyle,
  stepProgress,
  stepHeading,
  layout,
  theme,
  submitLabel,
  hover,
  afterSubmit,
  font,
  ...props
}: Frame &
  FormAppearance & {
    fields: FormField[];
    formMode?: FormMode;
    formSteps?: FormStep[];
    layout: "stacked" | "two-column";
    theme: FormTheme;
    submitLabel: string;
    hover?: Partial<ButtonHoverStyle>;
    afterSubmit?: FormCompletion;
    font?: SiteFont;
  }) {
  const { editing, published, publicationSlug, onboardingFormBlockId, forms, renderingPart, pages } =
    useWebsiteEnvironment();
  const onboardingSlug =
    published && !renderingPart && onboardingFormBlockId === props.id ? publicationSlug : undefined;
  const formId =
    published && !renderingPart && !onboardingSlug ? forms?.[props.id] : undefined;
  const [values, setValues] = useState<Record<string, FormValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState("");
  const inFlight = useRef(false);
  const [selectedStep, setSelectedStep] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const fieldGrid = useRef<HTMLDivElement>(null);
  const trap = useRef<HTMLInputElement>(null);
  const attemptKey = useRef("");
  const focusOnStepChange = useRef<string | true | null>(null);
  const multiStep = formMode === "multi-step";
  const steps = multiStep ? groupFormFields(fields, formSteps) : [];
  const stepIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === selectedStep),
  );
  const currentStep = steps[stepIndex];
  const currentStepId = currentStep?.id;
  const visibleFields = currentStep?.fields ?? fields;
  const nextStep = steps[stepIndex + 1];

  useEffect(() => {
    const target = focusOnStepChange.current;
    if (!target) return;
    focusOnStepChange.current = null;
    if (target === true) fieldGrid.current?.focus();
    else form.current?.querySelector<HTMLElement>(`[name="${target}"]`)?.focus();
  }, [currentStepId]);

  const moveTo = (stepId: string, focus: string | true = true) => {
    focusOnStepChange.current = focus;
    setSelectedStep(stepId);
  };

  const appearance = useSiteAppearance();
  const normalizedTheme = normalizeFormTheme(theme);
  const t = appearance ? resolveSitePaint(normalizedTheme, appearance) : normalizedTheme;
  const chips = normalizeFormChips(chipStyle, t);
  const navigation = normalizeFormNavigation(stepButtonStyle, t);
  const progress = normalizeFormProgress(stepProgress, t);
  const heading = normalizeFormStepHeading(stepHeading, t);
  const stepIntroId = `${props.id}-step-intro`;
  const stepTitle = heading.showTitle ? currentStep?.title.trim() : undefined;
  const stepDescription = heading.showDescription ? currentStep?.description?.trim() : undefined;
  const variables = {
    ...Object.fromEntries(
      Object.entries(t)
        .filter(([, value]) => typeof value === "number" || (typeof value === "string" && /^#/.test(value)))
        .map(([key, value]) => [
          `--form-${key}`,
          typeof value === "number" && key !== "labelWeight" ? `${value}px` : value,
        ]),
    ),
    "--form-button-space": paddingShorthand(formButtonPadding(t)),
  };
  const change = (id: string, value: FormValue) => {
    attemptKey.current = "";
    setValues((current) => ({ ...current, [id]: value }));
    setErrors((current) => ({ ...current, [id]: "" }));
    setMessage("");
  };
  const showErrors = (issues: Record<string, string>) => {
    setErrors(issues);
    const invalid = Object.keys(issues)[0];
    if (!invalid) return false;
    setMessage("Please check the highlighted fields.");
    const invalidStep = steps.find((step) => step.fields.some((field) => field.id === invalid));
    if (invalidStep && invalidStep.id !== currentStepId) moveTo(invalidStep.id, invalid);
    else form.current?.querySelector<HTMLElement>(`[name="${invalid}"]`)?.focus();
    return true;
  };
  const submitText = submitLabel?.trim() || "Send request";
  const submitHover = buttonHoverPresentation(hover);
  if (completed) {
    return (
      <BlockFrame {...props}>
        <p
          role="status"
          tabIndex={-1}
          // The form had the focus and is gone now.
          ref={(element) => element?.focus()}
          className={styles.response}
          style={{
            color: t.labelColor,
            fontFamily: font && SITE_FONTS.includes(font) ? siteFontStack(font) : undefined,
          }}
        >
          {completed}
        </p>
      </BlockFrame>
    );
  }
  return (
    <BlockFrame {...props}>
      <form
        ref={form}
        noValidate
        // Keeps answers out of the address if someone sends before the page has loaded.
        method="post"
        aria-busy={submitting}
        className={styles.form}
        data-layout={layout}
        style={
          {
            ...variables,
            ...(font && SITE_FONTS.includes(font) && { fontFamily: siteFontStack(font) }),
            "--button-width": t.buttonWidth === "full" ? "100%" : "auto",
            "--button-align":
              t.buttonAlign === "center"
                ? "center"
                : t.buttonAlign === "right"
                  ? "flex-end"
                  : "flex-start",
          } as CSSProperties
        }
        onSubmit={async (event) => {
          event.preventDefault();
          if (editing || inFlight.current) return;
          if (!fields.length) {
            setMessage("Add a form field before testing this form.");
            return;
          }
          if (showErrors(validateInquiry(nextStep ? visibleFields : fields, values))) return;
          if (nextStep) {
            moveTo(nextStep.id);
            setMessage("");
            return;
          }
          if (!onboardingSlug && !formId) {
            setMessage(
              published
                ? "This form can’t send messages from here yet."
                : "Preview only. Your answers look right, but nothing was sent. This form works on your published website.",
            );
            return;
          }
          inFlight.current = true;
          setSubmitting(true);
          setMessage(onboardingSlug ? "Saving your preferences…" : "Sending…");
          try {
            if (onboardingSlug) await submitSubscriberOnboarding(onboardingSlug, values);
            else
              await submitSiteForm(formId!, {
                values,
                key: (attemptKey.current ||= submissionKey()),
                trap: trap.current?.value,
              });
            const result = formCompletionResult(afterSubmit, pages, onboardingSlug
              ? { message: "Thanks! Your preferences are saved.", path: "/" }
              : { message: "Thanks! Your message was sent." });
            setCompleted(result.message);
            if (result.path) {
              if (onboardingSlug) window.location.replace(result.path);
              else window.location.assign(result.path);
            }
          } catch (problem) {
            if (problem instanceof ApiError) {
              const issues = Object.fromEntries(
                fields.flatMap(({ id }) => {
                  const message = problem.field(`values.${id}`);
                  return message ? [[id, message]] : [];
                }),
              );
              if (!showErrors(issues)) setMessage(problem.message);
            } else
              setMessage(
                onboardingSlug
                  ? "We couldn’t save your preferences. Please try again."
                  : "We couldn’t send your message. Please try again.",
              );
          } finally {
            inFlight.current = false;
            setSubmitting(false);
          }
        }}
      >
        {progress.placement === "above" && (
          <FormProgressIndicator step={stepIndex} count={steps.length} style={progress} />
        )}
        {currentStep && (
          <FormStepIntro
            id={stepIntroId}
            title={stepTitle}
            description={stepDescription}
            style={heading}
          />
        )}
        <div
          className={styles.formGrid}
          ref={fieldGrid}
          tabIndex={currentStep ? -1 : undefined}
          role={currentStep ? "group" : undefined}
          aria-label={
            currentStep && !stepTitle ? `Step ${stepIndex + 1} of ${steps.length}` : undefined
          }
          aria-labelledby={stepTitle ? `${stepIntroId}-title` : undefined}
          aria-describedby={stepDescription ? `${stepIntroId}-description` : undefined}
        >
          {visibleFields.map((field) => {
            const domId = `${props.id}-${field.id}`;
            const describedBy =
              [field.helpText && `${domId}-help`, errors[field.id] && `${domId}-error`]
                .filter(Boolean)
                .join(" ") || undefined;
            const common = {
              id: domId,
              name: field.id,
              required: field.required,
              disabled: editing || submitting,
              "aria-invalid": !!errors[field.id],
              "aria-describedby": describedBy,
            };
            const raw = values[field.id];
            const value = typeof raw === "string" ? raw : "";
            const selected = Array.isArray(raw) ? raw : [];
            const hiddenLabel = field.showLabel === false ? websiteStyles.srOnly : undefined;
            return (
              <div key={field.id} className={styles.field} data-width={field.width}>
                {field.type === "multi-select" ? (
                  <span id={`${domId}-label`} className={hiddenLabel || styles.fieldLabel}>
                    {field.label || "Choose options"}
                    {field.required && " *"}
                  </span>
                ) : (
                  field.type !== "checkbox" && (
                    <label htmlFor={domId} className={hiddenLabel}>
                      {field.label || "Field"}
                      {field.required && <span aria-hidden="true"> *</span>}
                    </label>
                  )
                )}
                {field.helpText && (
                  <small id={`${domId}-help`} className={styles.helpText}>
                    {field.helpText}
                  </small>
                )}
                {field.type === "multi-select" ? (
                  <FormChips
                    choices={field.choices}
                    selected={selected}
                    name={field.id}
                    style={chips}
                    disabled={editing || submitting}
                    invalid={!!errors[field.id]}
                    labelId={`${domId}-label`}
                    describedBy={describedBy}
                    onChange={(value) => change(field.id, value)}
                  />
                ) : field.type === "textarea" ? (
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
                    <span className={hiddenLabel}>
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
        {!fields.length && <p>Add fields to build your form.</p>}
        {formId && (
          // People never see or reach this field; simple bots fill it in.
          <div className={websiteStyles.srOnly} aria-hidden="true">
            <label>
              Leave this field empty
              <input ref={trap} name="hp-leave-empty" type="text" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
        )}
        {multiStep ? (
          <div
            className={styles.formActions}
            data-action-layout={navigation.layout}
            style={{ "--form-action-gap": `${navigation.gap}px` } as CSSProperties}
          >
            {stepIndex > 0 && (
              <FormStepButton
                disabled={editing || submitting}
                label={stepButtons?.backLabel?.trim() || "Back"}
                icon={stepButtons?.backIcon}
                style={navigation.back}
                onClick={() => {
                  setErrors({});
                  setMessage("");
                  moveTo(steps[stepIndex - 1].id);
                }}
              />
            )}
            <FormStepButton
              primary
              disabled={editing || submitting}
              style={nextStep ? navigation.primary : navigation.finish}
              inheritHover={!stepButtonStyle?.primary?.background && (!!nextStep || !stepButtonStyle?.finish?.background)}
              label={nextStep ? stepButtons?.nextLabel?.trim() || "Continue" : submitText}
              icon={nextStep ? stepButtons?.nextIcon : stepButtons?.finishIcon}
            />
          </div>
        ) : (
          <button className={`${styles.submit} ${websiteStyles.buttonInteraction}`} type="submit"
            disabled={editing || submitting} style={submitHover.variables as CSSProperties} {...submitHover.attributes}>
            {submitLabel || "Send request"}
          </button>
        )}
        {progress.placement === "below" && (
          <FormProgressIndicator step={stepIndex} count={steps.length} style={progress} />
        )}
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
  const { resolveHref } = useWebsiteEnvironment();
  return (
    <BlockFrame {...props}>
      <div
        className={`${styles.richText} ${websiteStyles.gradientCopy}`}
        style={{ "--text-accent": safeHex(accentColor, "#2370D5") } as CSSProperties}
      >
        <InlineCopy id={props.id} editing={props.puck.isEditing} html={html} resolveHref={resolveHref} />
      </div>
    </BlockFrame>
  );
}
