"use client";

import {
  createUsePuck, type Field, type FieldProps, type NumberField, type Overrides, type RadioField,
  type SelectField as PuckSelectField, type TextareaField, type TextField as PuckTextField,
} from "@puckeditor/core";
import type { ReactNode } from "react";
import { isOnOff, switchedOn } from "./puck-field-values";
import { Numeric, SegmentedField, SelectField, SwitchField, TextField } from "./style-inspector";
import styles from "./editor-shell.module.css";

type Props<Type extends Field> = FieldProps<Type> & { name: string };

const useFieldPuck = createUsePuck();

function Editable({ readOnly, children }: { readOnly?: boolean; children: ReactNode }) {
  return <fieldset className={styles.plainFieldset} disabled={readOnly}>{children}</fieldset>;
}

function WordsField({ field, name, value, readOnly, onChange }: Props<PuckTextField | TextareaField>) {
  return (
    <Editable readOnly={readOnly}>
      <TextField label={field.label ?? name} multiline={field.type === "textarea"} value={value ?? ""}
        placeholder={field.placeholder} onChange={onChange} />
    </Editable>
  );
}

function AmountField({ field, name, value, readOnly, onChange }: Props<NumberField>) {
  return (
    <Editable readOnly={readOnly}>
      <Numeric label={field.label ?? name} value={value} min={field.min} max={field.max} step={field.step}
        placeholder={field.placeholder} unit={field.metadata?.unit} onChange={onChange} />
    </Editable>
  );
}

function ChoiceField({ field, name, value, readOnly, onChange }: Props<PuckSelectField | RadioField>) {
  const Choices = field.type === "radio" ? SegmentedField : SelectField;
  return (
    <Editable readOnly={readOnly}>
      <Choices label={field.label ?? name} value={String(value)}
        options={field.options.map((option) => ({ label: option.label, value: String(option.value) }))}
        onChange={(next: string) => onChange(field.options.find((option) => String(option.value) === next)?.value)} />
    </Editable>
  );
}

function OnOffField({ field, name, value, readOnly, onChange }: Props<RadioField>) {
  const defaults = useFieldPuck(({ config, selectedItem }) =>
    selectedItem && config.components[selectedItem.type]?.defaultProps);
  return (
    <Editable readOnly={readOnly}>
      <SwitchField label={field.label ?? name} checked={switchedOn(value, defaults, name)} onChange={onChange} />
    </Editable>
  );
}

/** Every widget setting is drawn with the same controls as the rest of the panel. */
export const puckFields: Pick<Overrides, "fieldTypes" | "fieldLabel"> = {
  fieldTypes: {
    text: WordsField,
    textarea: WordsField,
    number: AmountField,
    select: ChoiceField,
    radio: (props: Props<RadioField>) =>
      isOnOff(props.field.options) ? <OnOffField {...props} /> : <ChoiceField {...props} />,
    object: ({ children }: { children: ReactNode }) => <div className={styles.fieldGroup}>{children}</div>,
  } as Overrides["fieldTypes"],
  // Lists and groups keep the library's own editing, under our heading.
  fieldLabel: ({ label, children, el: Element = "label" }) => (
    <Element className={styles.fieldHeading}>
      <span>{label}</span>
      {children}
    </Element>
  ),
};
