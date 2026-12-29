"use client";

import { useId, type ReactNode } from "react";
import { createUsePuck, useGetPuck } from "@puckeditor/core";
import { ButtonHoverControl, SignupIconToggle } from "@/components/editor/button-controls";
import { ColorMenuField } from "@/components/editor/color-picker";
import { FontField } from "@/components/editor/font-picker";
import { InspectorSection } from "@/components/editor/inspector-section";
import { PaddingControl } from "@/components/editor/padding-control";
import { Numeric, SelectField } from "@/components/editor/style-inspector";
import shell from "@/components/editor/editor-shell.module.css";
import { FormFieldsEditor, FormStepsEditor } from "./form-fields-editor";
import { formButtonPadding, normalizeFormTheme, type FormTheme } from "./builder-model";
import { normalizeSubscribeTheme, type SubscribeTheme } from "./widget-style";
import {
  FormChipControls,
  FormNavigationControls,
  FormProgressControls,
  FormStepHeadingControls,
} from "./form-style-controls";
import { useWebsiteEnvironment } from "./environment";
import { SITE_FONTS, type SiteFont } from "./site-appearance";
import { SUBSCRIBER_ONBOARDING_FORM_ID, type FormCompletion } from "./form-completion";
import type { EmailFormStyle, WebsiteProps } from "./model";
import styles from "./form-editor.module.css";

const useFormPuck = createUsePuck();

function TextRow({
  label,
  value,
  maxLength = 120,
  onChange,
}: {
  label: string;
  value: string;
  maxLength?: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className={`${shell.fieldRow} ${styles.textRow}`}>
      <span>{label}</span>
      <input
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function FontRow({ value, onChange }: { value?: SiteFont; onChange: (font?: SiteFont) => void }) {
  return (
    <FontField
      label="Font"
      value={value ?? ""}
      onChange={(font) => onChange(SITE_FONTS.find((name) => name === font))}
      fonts={SITE_FONTS}
      defaultOption={{ value: "", label: "Inherit" }}
    />
  );
}

function CompletionSettings({
  subscription,
  onboarding = false,
  value,
  onChange,
}: {
  subscription: boolean;
  onboarding?: boolean;
  value?: FormCompletion;
  onChange: (value?: FormCompletion) => void;
}) {
  const { pages = [] } = useWebsiteEnvironment();
  const action = value?.action ?? (onboarding ? "page" : "message");
  const fallback = subscription
    ? "Thanks for signing up."
    : onboarding
      ? "Thanks! Your preferences are saved."
      : "Thanks! Your response was submitted.";
  return (
    <InspectorSection
      title={subscription ? "After someone signs up" : "After submission"}
      initiallyOpen
    >
      <div className={shell.inspectorSegments} role="group" aria-label="After submission action">
        {(
          [
            ["message", "Show message"],
            ["page", "Open page"],
          ] as const
        ).map(([option, label]) => (
          <button
            key={option}
            type="button"
            aria-pressed={action === option}
            onClick={() => onChange({ ...value, action: option })}
          >
            {label}
          </button>
        ))}
      </div>
      {action === "message" ? (
        <textarea
          className={styles.completionMessage}
          aria-label="Success message"
          value={value?.message ?? ""}
          placeholder={fallback}
          maxLength={500}
          rows={2}
          onChange={(event) => onChange({ ...value, action, message: event.target.value })}
        />
      ) : (
        <SelectField
          label="Page"
          value={value?.pageId ?? ""}
          options={[
            { value: "", label: onboarding && !value ? "Home" : "Choose a page" },
            ...(value?.pageId && !pages.some(({ id }) => id === value.pageId)
              ? [{ value: value.pageId, label: "Page unavailable" }]
              : []),
            ...pages.map((page) => ({ label: `${page.name} (${page.path})`, value: page.id })),
          ]}
          onChange={(pageId) => onChange({ ...value, action, pageId: pageId || undefined })}
        />
      )}
      {subscription && (
        <small className={shell.fieldHint}>
          When subscriber onboarding is enabled, it opens first.
        </small>
      )}
      {onboarding && value && (
        <button className={styles.formReset} type="button" onClick={() => onChange(undefined)}>
          Restore default action
        </button>
      )}
    </InspectorSection>
  );
}

export function EmailFormSettings({
  props,
  onChange,
  afterButton,
}: {
  props: EmailFormStyle;
  onChange: (patch: Partial<EmailFormStyle>) => void;
  afterButton?: ReactNode;
}) {
  const theme = normalizeSubscribeTheme(props.theme);
  const emailSettings = useId();
  const setTheme = (patch: Partial<SubscribeTheme>) =>
    onChange({ theme: { ...props.theme, ...patch } });
  return (
    <>
      <InspectorSection title="Fields" initiallyOpen>
        <details className={styles.emailField}>
          <summary aria-controls={emailSettings}>
            <span>Email address</span>
            <span className={styles.fieldStatus} data-required="true">
              Needed
            </span>
            <span className={styles.fieldMore}>···</span>
          </summary>
          <div id={emailSettings}>
            <TextRow
              label="Placeholder"
              value={props.placeholder ?? ""}
              maxLength={254}
              onChange={(placeholder) => onChange({ placeholder })}
            />
          </div>
        </details>
      </InspectorSection>
      <InspectorSection title="Button" initiallyOpen>
        {(!props.compact || props.showIcon === false) && (
          <TextRow label="Text" value={props.label} onChange={(label) => onChange({ label })} />
        )}
        <ColorMenuField
          label="Color"
          value={theme.buttonBackground}
          onChange={(buttonBackground) => setTheme({ buttonBackground })}
        />
        <details className={styles.formDetails}>
          <summary>More button settings</summary>
          <div>
            <ColorMenuField
              label="Text color"
              value={theme.buttonColor}
              onChange={(buttonColor) => setTheme({ buttonColor })}
            />
            <SignupIconToggle
              value={props.showIcon}
              onChange={(showIcon) => onChange({ showIcon })}
            />
            {props.showIcon !== false && (
              <TextRow
                label="Icon URL"
                value={props.icon ?? ""}
                maxLength={2048}
                onChange={(icon) => onChange({ icon })}
              />
            )}
            <SelectField
              label="Button style"
              value={props.compact ? "Compact" : "Standard"}
              options={["Standard", "Compact"]}
              onChange={(option) => onChange({ compact: option === "Compact" })}
            />
            <Numeric
              label="Corners"
              value={theme.buttonRadius}
              max={200}
              unit="px"
              onChange={(buttonRadius) => setTheme({ buttonRadius })}
            />
          </div>
        </details>
      </InspectorSection>
      {afterButton}
      <InspectorSection title="Box style" summary={theme.radius ? "Rounded" : "Square"}>
        <SelectField
          label="Layout"
          value={props.layout ?? "auto"}
          options={[
            { value: "auto", label: "Automatic" },
            { value: "inline", label: "Inline" },
            { value: "stacked", label: "Stacked" },
          ]}
          onChange={(layout) =>
            onChange({ layout: layout === "inline" || layout === "stacked" ? layout : "auto" })
          }
        />
        <ColorMenuField
          label="Background"
          value={theme.background}
          onChange={(background) => setTheme({ background })}
        />
        <Numeric
          label="Corners"
          value={theme.radius}
          max={200}
          unit="px"
          onChange={(radius) => setTheme({ radius })}
        />
      </InspectorSection>
      <InspectorSection
        title="Typography"
        summary={`${props.font ?? "Inherit"}, ${props.compact && props.theme?.inputSize === undefined ? 12 : theme.inputSize}`}
      >
        <FontRow value={props.font} onChange={(font) => onChange({ font })} />
        <ColorMenuField
          label="Input color"
          value={theme.inputColor}
          onChange={(inputColor) => setTheme({ inputColor })}
        />
        <ColorMenuField
          label="Placeholder"
          value={theme.placeholderColor}
          onChange={(placeholderColor) => setTheme({ placeholderColor })}
        />
        <Numeric
          label="Input size"
          value={props.compact && props.theme?.inputSize === undefined ? 12 : theme.inputSize}
          min={8}
          max={72}
          unit="px"
          onChange={(inputSize) => setTheme({ inputSize })}
        />
        <Numeric
          label="Button size"
          value={theme.buttonSize}
          min={8}
          max={72}
          unit="px"
          onChange={(buttonSize) => setTheme({ buttonSize })}
        />
      </InspectorSection>
      <InspectorSection
        title="When the mouse is over it"
        summary={props.hover?.enabled ? "Custom" : "Default"}
      >
        <ButtonHoverControl
          value={props.hover}
          onChange={(hover) => onChange({ hover })}
          allowIconColour={
            props.showIcon !== false && !/^(https?:\/\/|\/(?!\/))/i.test(props.icon ?? "")
          }
        />
      </InspectorSection>
    </>
  );
}

const boxNumbers = [
  ["radius", "Corners", 0, 40],
  ["borderWidth", "Border width", 0, 4],
  ["inputHeight", "Input height", 32, 90],
  ["fieldPadding", "Input padding", 4, 30],
  ["gap", "Field spacing", 4, 64],
] as const;

function GeneralFormSettings({
  id,
  props,
  onChange,
}: {
  id: string;
  props: WebsiteProps["Form"];
  onChange: (patch: Partial<WebsiteProps["Form"]>) => void;
}) {
  const multiStep = props.formMode === "multi-step";
  const theme = normalizeFormTheme(props.theme);
  const buttonSides = formButtonPadding(theme);
  const setTheme = (patch: Partial<FormTheme>) => onChange({ theme: { ...props.theme, ...patch } });
  return (
    <>
      <InspectorSection title="Fields" initiallyOpen>
        <SelectField
          label="Form mode"
          value={multiStep ? "Multi-step" : "Single step"}
          options={["Single step", "Multi-step"]}
          onChange={(mode) =>
            onChange({ formMode: mode === "Multi-step" ? "multi-step" : "single-step" })
          }
        />
        {multiStep ? (
          <FormStepsEditor blockId={id} value={props.fields} steps={props.formSteps} />
        ) : (
          <FormFieldsEditor value={props.fields} onChange={(fields) => onChange({ fields })} />
        )}
      </InspectorSection>
      <InspectorSection title={multiStep ? "Step buttons" : "Button"} initiallyOpen>
        {multiStep ? (
          <FormNavigationControls
            theme={theme}
            value={props.stepButtonStyle}
            onChange={(stepButtonStyle) => onChange({ stepButtonStyle })}
            buttons={props.stepButtons}
            onButtonsChange={(stepButtons) => onChange({ stepButtons })}
            finishText={props.submitLabel}
            onFinishText={(submitLabel) => onChange({ submitLabel })}
          />
        ) : (
          <>
            <TextRow
              label="Text"
              value={props.submitLabel}
              onChange={(submitLabel) => onChange({ submitLabel })}
            />
            <ColorMenuField
              label="Color"
              value={theme.buttonBackground}
              onChange={(buttonBackground) => setTheme({ buttonBackground })}
            />
            <ColorMenuField
              label="Text color"
              value={theme.buttonColor}
              onChange={(buttonColor) => setTheme({ buttonColor })}
            />
          </>
        )}
        <details className={styles.formDetails}>
          <summary>{multiStep ? "Button defaults" : "More button settings"}</summary>
          <div>
            {multiStep && (
              <>
                <ColorMenuField
                  label="Color"
                  value={theme.buttonBackground}
                  onChange={(buttonBackground) => setTheme({ buttonBackground })}
                />
                <ColorMenuField
                  label="Text color"
                  value={theme.buttonColor}
                  onChange={(buttonColor) => setTheme({ buttonColor })}
                />
                <ColorMenuField
                  label="Hover color"
                  value={theme.buttonHover}
                  onChange={(buttonHover) => setTheme({ buttonHover })}
                />
              </>
            )}
            <Numeric
              label="Corners"
              value={theme.buttonRadius}
              max={99}
              unit="px"
              onChange={(buttonRadius) => setTheme({ buttonRadius })}
            />
            <PaddingControl
              value={buttonSides}
              pixelsOnly
              onChange={(patch) => setTheme({ buttonSides: { ...buttonSides, ...patch } })}
            />
            <SelectField
              label="Width"
              value={theme.buttonWidth}
              options={[
                { value: "auto", label: "Automatic" },
                { value: "full", label: "Full width" },
              ]}
              onChange={(value) => setTheme({ buttonWidth: value === "full" ? "full" : "auto" })}
            />
            <SelectField
              label="Alignment"
              value={theme.buttonAlign}
              options={[
                { value: "left", label: "Left" },
                { value: "center", label: "Center" },
                { value: "right", label: "Right" },
              ]}
              onChange={(value) =>
                setTheme({ buttonAlign: value === "center" || value === "right" ? value : "left" })
              }
            />
          </div>
        </details>
      </InspectorSection>
      <CompletionSettings
        subscription={false}
        onboarding={id === SUBSCRIBER_ONBOARDING_FORM_ID}
        value={props.afterSubmit}
        onChange={(afterSubmit) => onChange({ afterSubmit })}
      />
      <InspectorSection title="Box style" summary={theme.radius ? "Rounded" : "Square"}>
        <SelectField
          label="Layout"
          value={props.layout}
          options={[
            { value: "stacked", label: "Single column" },
            { value: "two-column", label: "Two columns" },
          ]}
          onChange={(layout) =>
            onChange({ layout: layout === "two-column" ? "two-column" : "stacked" })
          }
        />
        <ColorMenuField
          label="Background"
          value={theme.fieldBackground}
          onChange={(fieldBackground) => setTheme({ fieldBackground })}
        />
        <ColorMenuField
          label="Border"
          value={theme.borderColor}
          onChange={(borderColor) => setTheme({ borderColor })}
        />
        <ColorMenuField
          label="Focus"
          value={theme.focusColor}
          onChange={(focusColor) => setTheme({ focusColor })}
        />
        {boxNumbers.map(([key, label, min, max]) => (
          <Numeric
            key={key}
            label={label}
            min={min}
            max={max}
            value={theme[key]}
            unit="px"
            onChange={(value) => setTheme({ [key]: value })}
          />
        ))}
      </InspectorSection>
      <InspectorSection title="Labels" summary={`${theme.labelSize} px`}>
        <ColorMenuField
          label="Color"
          value={theme.labelColor}
          onChange={(labelColor) => setTheme({ labelColor })}
        />
        <Numeric
          label="Size"
          value={theme.labelSize}
          min={10}
          max={24}
          unit="px"
          onChange={(labelSize) => setTheme({ labelSize })}
        />
        <SelectField
          label="Weight"
          value={String(theme.labelWeight)}
          onChange={(value) => setTheme({ labelWeight: Number(value) })}
          options={[
            { value: "400", label: "Regular" },
            { value: "500", label: "Medium" },
            { value: "600", label: "Semibold" },
            { value: "700", label: "Bold" },
          ]}
        />
        <Numeric
          label="Spacing"
          value={theme.labelGap}
          max={24}
          unit="px"
          onChange={(labelGap) => setTheme({ labelGap })}
        />
      </InspectorSection>
      <InspectorSection
        title="Typography"
        summary={`${props.font ?? "Inherit"}, ${theme.fontSize}`}
      >
        <FontRow value={props.font} onChange={(font) => onChange({ font })} />
        <ColorMenuField
          label="Input color"
          value={theme.fieldColor}
          onChange={(fieldColor) => setTheme({ fieldColor })}
        />
        <ColorMenuField
          label="Placeholder"
          value={theme.placeholderColor}
          onChange={(placeholderColor) => setTheme({ placeholderColor })}
        />
        <ColorMenuField
          label="Error color"
          value={theme.errorColor}
          onChange={(errorColor) => setTheme({ errorColor })}
        />
        <Numeric
          label="Input size"
          value={theme.fontSize}
          min={10}
          max={28}
          unit="px"
          onChange={(fontSize) => setTheme({ fontSize })}
        />
        <Numeric
          label="Button size"
          value={theme.buttonSize}
          min={10}
          max={28}
          unit="px"
          onChange={(buttonSize) => setTheme({ buttonSize })}
        />
      </InspectorSection>
      {!multiStep && (
        <InspectorSection
          title="When the mouse is over it"
          summary={props.hover?.enabled ? "Custom" : "Default"}
        >
          <ButtonHoverControl
            value={props.hover}
            baseBackground={theme.buttonHover}
            allowIconColour={false}
            onChange={(hover) => onChange({ hover })}
          />
        </InspectorSection>
      )}
      {props.fields?.some((field) => field.type === "multi-select") && (
        <InspectorSection title="Choices">
          <FormChipControls
            value={props.chipStyle}
            theme={theme}
            onChange={(chipStyle) => onChange({ chipStyle })}
          />
        </InspectorSection>
      )}
      {multiStep && (
        <>
          <InspectorSection title="Step headings">
            <FormStepHeadingControls
              value={props.stepHeading}
              theme={theme}
              onChange={(stepHeading) => onChange({ stepHeading })}
            />
          </InspectorSection>
          <InspectorSection title="Step progress">
            <FormProgressControls
              value={props.stepProgress}
              theme={theme}
              onChange={(stepProgress) => onChange({ stepProgress })}
            />
          </InspectorSection>
        </>
      )}
    </>
  );
}

export function WebsiteFormInspector() {
  const selected = useFormPuck((api) => api.selectedItem);
  const getPuck = useGetPuck();
  if (selected?.type !== "Form" && selected?.type !== "SubscribeForm") return null;
  const { id } = selected.props;
  const readOnly = !getPuck().getPermissions({ item: selected }).edit;
  function replace(patch: Partial<WebsiteProps["Form"]> | Partial<WebsiteProps["SubscribeForm"]>) {
    const { dispatch, getSelectorForId, getItemById, getPermissions } = getPuck();
    const item = getItemById(id);
    const selector = getSelectorForId(id);
    if (!selector || !item || item.type !== selected?.type || !getPermissions({ item }).edit)
      return;
    dispatch({
      type: "replace",
      destinationZone: selector.zone,
      destinationIndex: selector.index,
      data: { ...item, props: { ...item.props, ...patch } },
    });
  }
  return (
    <fieldset className={styles.inspectorForm} disabled={readOnly}>
      {selected.type === "Form" ? (
        <GeneralFormSettings id={id} props={selected.props} onChange={replace} />
      ) : (
        <EmailFormSettings props={selected.props} onChange={replace} afterButton={
          <CompletionSettings
            subscription
            value={selected.props.afterSubmit}
            onChange={(afterSubmit) => replace({ afterSubmit })}
          />
        } />
      )}
    </fieldset>
  );
}
