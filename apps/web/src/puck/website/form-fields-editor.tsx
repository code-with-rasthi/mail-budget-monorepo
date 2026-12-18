"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createUsePuck, useGetPuck } from "@puckeditor/core";
import { ButtonIconPicker } from "@/components/editor/button-controls";
import { EditorIcon } from "@/components/editor/editor-icon";
import {
  defaultFormSteps,
  exampleFormFields,
  fieldsAfterStepChange,
  formStepGroups,
  FORM_TYPES,
  type FormField,
  type FormStep,
} from "./builder-model";
import shared from "./builder-widgets.module.css";
import styles from "./form-editor.module.css";

const MAX_FIELDS = 30;
const MAX_STEPS = 12;
const useFormPuck = createUsePuck();

const fieldTypes: Record<FormField["type"], string> = {
  text: "Short text",
  email: "Email",
  tel: "Phone",
  url: "URL",
  textarea: "Long text",
  select: "Dropdown",
  checkbox: "Checkbox",
  "multi-select": "Multi-select",
};

function swapItems<T>(items: T[], from: number, to: number) {
  if (from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

function ChoiceEditor({
  field,
  update,
}: {
  field: FormField;
  update: (patch: Partial<FormField>) => void;
}) {
  const choices = field.choices ?? [];
  const patchChoice = (id: string, patch: Partial<(typeof choices)[number]>) =>
    update({
      choices: choices.map((choice) => (choice.id === id ? { ...choice, ...patch } : choice)),
    });
  return (
    <fieldset>
      <legend>Choices</legend>
      {choices.map((choice, index) => (
        <div className={shared.choiceEditorItem} key={choice.id}>
          <div className={shared.choiceRow}>
            <input
              aria-label={`Choice ${index + 1}`}
              value={choice.label}
              maxLength={150}
              onChange={(event) => patchChoice(choice.id, { label: event.target.value })}
            />
            <button
              type="button"
              aria-label={`Remove choice ${index + 1}`}
              onClick={() => update({ choices: choices.filter((item) => item.id !== choice.id) })}
            >
              Remove
            </button>
          </div>
          <ButtonIconPicker
            compact
            label={`Choice ${index + 1} icon`}
            value={choice.icon}
            onChange={(icon) => patchChoice(choice.id, { icon })}
          />
        </div>
      ))}
      <button
        type="button"
        disabled={choices.length >= 30}
        onClick={() =>
          update({
            choices: [
              ...choices,
              { id: `choice-${crypto.randomUUID()}`, label: `Option ${choices.length + 1}` },
            ],
          })
        }
      >
        ＋ Add choice
      </button>
      <label>
        Minimum selections
        <input
          type="number"
          min={1}
          max={field.maxChoices ?? 30}
          value={field.minChoices ?? ""}
          onChange={(event) =>
            update({
              minChoices: event.target.validity.valid
                ? event.target.valueAsNumber || undefined
                : field.minChoices,
            })
          }
        />
      </label>
      <label>
        Maximum selections
        <input
          type="number"
          min={field.minChoices ?? 1}
          max={30}
          value={field.maxChoices ?? ""}
          onChange={(event) =>
            update({
              maxChoices: event.target.validity.valid
                ? event.target.valueAsNumber || undefined
                : field.maxChoices,
            })
          }
        />
      </label>
    </fieldset>
  );
}

function FieldSettings({
  field,
  update,
  focusLabel,
}: {
  field: FormField;
  update: (patch: Partial<FormField>) => void;
  focusLabel: boolean;
}) {
  const labelInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusLabel) labelInput.current?.focus();
  }, [focusLabel]);
  return (
    <>
      <label>
        Label
        <input
          ref={labelInput}
          value={field.label}
          maxLength={120}
          onChange={(event) => update({ label: event.target.value })}
        />
      </label>
      <label>
        Field type
        <select
          value={field.type}
          onChange={(event) => {
            const type = event.target.value as FormField["type"];
            update({
              type,
              options:
                type === "select" && !field.options.length
                  ? ["Option 1", "Option 2"]
                  : field.options,
              choices:
                type === "multi-select" && !field.choices
                  ? [
                      { id: "option-1", label: "Option 1" },
                      { id: "option-2", label: "Option 2" },
                    ]
                  : field.choices,
            });
          }}
        >
          {FORM_TYPES.map((type) => (
            <option key={type} value={type}>
              {fieldTypes[type]}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.required}>
        <input
          type="checkbox"
          checked={field.required}
          onChange={(event) => update({ required: event.target.checked })}
        />
        Required
      </label>
      {field.type === "select" && (
        <label>
          Options (one per line)
          <textarea
            value={field.options.join("\n")}
            onChange={(event) =>
              update({
                options: event.target.value
                  .split("\n")
                  .slice(0, 30)
                  .map((option) => option.slice(0, 150)),
              })
            }
          />
        </label>
      )}
      {field.type === "multi-select" && <ChoiceEditor field={field} update={update} />}
      <details className={styles.disclosure}>
        <summary>Field settings</summary>
        <label className={styles.required}>
          <input
            type="checkbox"
            checked={field.showLabel !== false}
            onChange={(event) => update({ showLabel: event.target.checked })}
          />
          Show field label
        </label>
        {field.type !== "checkbox" && field.type !== "multi-select" && (
          <label>
            Placeholder
            <input
              value={field.placeholder}
              maxLength={300}
              onChange={(event) => update({ placeholder: event.target.value })}
            />
          </label>
        )}
        <label>
          Help text
          <input
            value={field.helpText ?? ""}
            maxLength={300}
            onChange={(event) => update({ helpText: event.target.value })}
          />
        </label>
        <label>
          Width in two-column layout
          <select
            value={field.width}
            onChange={(event) =>
              update({
                width: event.target.value === "half" ? "half" : "full",
              })
            }
          >
            <option value="full">Full width</option>
            <option value="half">Half width</option>
          </select>
        </label>
      </details>
    </>
  );
}

type EditFields = (apply: (fields: FormField[]) => FormField[]) => void;

function FieldsList({
  fields,
  total,
  stepId,
  steps = [],
  editFields,
  moveToStep,
  readOnly,
}: {
  fields: FormField[];
  total: number;
  stepId?: string;
  steps?: FormStep[];
  editFields: EditFields;
  moveToStep?: (id: string) => void;
  readOnly?: boolean;
}) {
  const id = useId();
  const [activeField, setActiveField] = useState<string | null>(null);
  const [focusField, setFocusField] = useState<string | null>(null);
  const otherSteps = steps.filter((step) => step.id !== stepId);
  const update = (id: string, patch: Partial<FormField>) =>
    editFields((current) =>
      current.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    );
  const add = () => {
    const field: FormField = {
      id: `field-${crypto.randomUUID()}`,
      type: "text",
      label: "",
      placeholder: "",
      required: false,
      width: "full",
      options: [],
      ...(stepId && { stepId }),
    };
    editFields((current) => (current.length < MAX_FIELDS ? [...current, field] : current));
    setActiveField(field.id);
    setFocusField(field.id);
  };
  return (
    <div className={styles.fieldList}>
      {fields.length === 0 && <p className={styles.empty}>No fields yet.</p>}
      {fields.map((field, index) => {
        const label = field.label || "Untitled field";
        const open = activeField === field.id;
        const fieldPanel = `${id}-${field.id}`;
        return (
          <div className={styles.fieldCard} key={field.id}>
            <button
              className={styles.fieldToggle}
              type="button"
              aria-expanded={open}
              aria-controls={fieldPanel}
              onClick={() => {
                setActiveField(open ? null : field.id);
                setFocusField(null);
              }}
            >
              <span className={styles.itemTitle}>
                <strong>{label}</strong>
                <small>
                  {fieldTypes[field.type]}
                  {field.required && " · Required"}
                </small>
              </span>
              <EditorIcon name="chevron" size={14} />
            </button>
            <div id={fieldPanel} hidden={!open}>
              {open && (
                <fieldset className={styles.fieldBody} disabled={readOnly} aria-label={label}>
                  <FieldSettings
                    field={field}
                    update={(patch) => update(field.id, patch)}
                    focusLabel={focusField === field.id}
                  />
                  <details className={styles.disclosure}>
                    <summary>Field actions</summary>
                    {otherSteps.length > 0 && (
                      <label>
                        Move to step
                        <select
                          value=""
                          onChange={(event) => {
                            const destination = event.target.value;
                            if (!destination) return;
                            editFields((current) => {
                              const moved = current.find((item) => item.id === field.id);
                              return moved
                                ? [
                                    ...current.filter((item) => item.id !== field.id),
                                    { ...moved, stepId: destination },
                                  ]
                                : current;
                            });
                            moveToStep?.(destination);
                          }}
                        >
                          <option value="">Choose a step</option>
                          {steps.map(
                            (step, position) =>
                              step.id !== stepId && (
                                <option key={step.id} value={step.id}>
                                  {step.title || `Step ${position + 1}`}
                                </option>
                              ),
                          )}
                        </select>
                      </label>
                    )}
                    <div className={styles.actionRow}>
                      {([-1, 1] as const).map((offset) => (
                        <button
                          key={offset}
                          type="button"
                          disabled={!fields[index + offset]}
                          onClick={() =>
                            editFields((current) =>
                              swapItems(
                                current,
                                current.findIndex((item) => item.id === field.id),
                                current.findIndex((item) => item.id === fields[index + offset]?.id),
                              ),
                            )
                          }
                        >
                          {offset < 0 ? "Move up" : "Move down"}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={total >= MAX_FIELDS}
                        onClick={() => {
                          const copyId = `field-${crypto.randomUUID()}`;
                          editFields((current) => {
                            const position = current.findIndex((item) => item.id === field.id);
                            if (position < 0 || current.length >= MAX_FIELDS) return current;
                            const original = current[position];
                            return [
                              ...current.slice(0, position + 1),
                              {
                                ...structuredClone(original),
                                id: copyId,
                                label: `${label} copy`.slice(0, 120),
                              },
                              ...current.slice(position + 1),
                            ];
                          });
                          setActiveField(copyId);
                          setFocusField(copyId);
                        }}
                      >
                        Duplicate
                      </button>
                    </div>
                  </details>
                  <button
                    type="button"
                    className={styles.danger}
                    onClick={() =>
                      editFields((current) => current.filter((item) => item.id !== field.id))
                    }
                  >
                    Remove field
                  </button>
                </fieldset>
              )}
            </div>
          </div>
        );
      })}
      <button
        className={styles.addField}
        type="button"
        disabled={readOnly || total >= MAX_FIELDS}
        onClick={add}
      >
        <EditorIcon name="plus" size={15} />
        Add field
      </button>
      {total >= MAX_FIELDS && (
        <small className={styles.empty}>The form has reached its 30-field limit.</small>
      )}
    </div>
  );
}

export function FormFieldsEditor({
  value = [],
  onChange,
  readOnly,
}: {
  value?: FormField[];
  onChange: (value: FormField[]) => void;
  readOnly?: boolean;
}) {
  return (
    <div className={`${shared.fieldEditor} ${styles.formBuilder}`}>
      <FieldsList
        fields={value}
        total={value.length}
        readOnly={readOnly}
        editFields={(apply) => onChange(apply(value))}
      />
    </div>
  );
}

type FormStructure = { fields: FormField[]; formSteps: FormStep[] };

export function MultiStepFormField({ readOnly }: { readOnly?: boolean }) {
  const selected = useFormPuck((api) => api.selectedItem);
  if (selected?.type !== "Form") return <></>;
  return (
    <FormStepsEditor
      key={selected.props.id}
      blockId={selected.props.id}
      value={selected.props.fields}
      steps={selected.props.formSteps}
      readOnly={readOnly}
    />
  );
}

function FormStepsEditor({
  blockId,
  value = [],
  steps = defaultFormSteps,
  readOnly,
}: {
  blockId: string;
  value?: FormField[];
  steps?: FormStep[];
  readOnly?: boolean;
}) {
  const getPuck = useGetPuck();
  const id = useId();
  const stepName = useRef<HTMLInputElement>(null);
  const [openStep, setOpenStep] = useState<string | null>();
  const [focusStep, setFocusStep] = useState<string | null>(null);
  const active =
    openStep === null ? null : (steps.find((step) => step.id === openStep)?.id ?? steps[0]?.id);

  useEffect(() => {
    if (focusStep && focusStep === active) stepName.current?.focus();
  }, [active, focusStep]);

  function update(apply: (structure: FormStructure) => Partial<FormStructure>) {
    if (readOnly) return;
    const { dispatch, getItemById, getSelectorForId } = getPuck();
    const selector = getSelectorForId(blockId);
    if (!selector) return;
    const item = getItemById(blockId);
    if (item?.type !== "Form" || item.props.formMode !== "multi-step") return;
    const patch = apply({
      fields: item.props.fields ?? [],
      formSteps: item.props.formSteps ?? defaultFormSteps,
    });
    dispatch({
      type: "replace",
      destinationZone: selector.zone,
      destinationIndex: selector.index,
      data: { ...item, props: { ...item.props, ...patch } },
    });
  }

  function changeStepOrder(apply: (current: FormStep[]) => FormStep[]) {
    update(({ fields, formSteps }) => {
      const next = apply(formSteps);
      return { formSteps: next, fields: fieldsAfterStepChange(fields, formSteps, next) };
    });
  }

  return (
    <div className={`${shared.fieldEditor} ${styles.formBuilder}`}>
      {formStepGroups(value, steps).map((step, index) => {
        const open = active === step.id;
        const panel = `${id}-${step.id}`;
        const destination = steps[index - 1] ?? steps[index + 1];
        return (
          <section className={styles.stepCard} key={step.id}>
            <button
              className={styles.stepToggle}
              type="button"
              aria-expanded={open}
              aria-controls={panel}
              aria-label={`Step ${index + 1}, ${step.title || "untitled"}, ${step.fields.length} ${step.fields.length === 1 ? "field" : "fields"}`}
              onClick={() => {
                setOpenStep(open ? null : step.id);
                setFocusStep(null);
              }}
            >
              <span className={styles.stepNumber} aria-hidden="true">
                {index + 1}
              </span>
              <span className={styles.itemTitle}>
                <strong>{step.title || "Untitled step"}</strong>
                <small>
                  {step.fields.length} {step.fields.length === 1 ? "field" : "fields"}
                </small>
              </span>
              <EditorIcon name="chevron" size={16} />
            </button>
            <div id={panel} hidden={!open}>
              {open && (
                <div className={styles.stepBody}>
                  <label>
                    Step name
                    <input
                      ref={stepName}
                      value={step.title}
                      maxLength={120}
                      placeholder={`Step ${index + 1}`}
                      readOnly={readOnly}
                      onChange={(event) => {
                        const title = event.target.value;
                        update(({ formSteps }) => ({
                          formSteps: formSteps.map((item) =>
                            item.id === step.id ? { ...item, title } : item,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Step description
                    <textarea
                      value={step.description ?? ""}
                      maxLength={300}
                      placeholder="Optional text below the step title"
                      readOnly={readOnly}
                      onChange={(event) => {
                        const description = event.target.value;
                        update(({ formSteps }) => ({
                          formSteps: formSteps.map((item) =>
                            item.id === step.id ? { ...item, description } : item,
                          ),
                        }));
                      }}
                    />
                  </label>
                  <FieldsList
                    fields={step.fields}
                    total={value.length}
                    stepId={step.id}
                    steps={steps}
                    readOnly={readOnly}
                    moveToStep={setOpenStep}
                    editFields={(apply) => update(({ fields }) => ({ fields: apply(fields) }))}
                  />
                  <details className={styles.disclosure}>
                    <summary>Step actions</summary>
                    <div className={styles.actionRow}>
                      {([-1, 1] as const).map((offset) => (
                        <button
                          key={offset}
                          type="button"
                          disabled={readOnly || !steps[index + offset]}
                          onClick={() =>
                            changeStepOrder((current) => {
                              const position = current.findIndex((item) => item.id === step.id);
                              return swapItems(current, position, position + offset);
                            })
                          }
                        >
                          {offset < 0 ? "Move step up" : "Move step down"}
                        </button>
                      ))}
                      {destination && (
                        <button
                          type="button"
                          className={styles.danger}
                          disabled={readOnly}
                          onClick={() => {
                            changeStepOrder((current) =>
                              current.length > 1
                                ? current.filter((item) => item.id !== step.id)
                                : current,
                            );
                            setOpenStep(destination.id);
                          }}
                        >
                          Remove step
                        </button>
                      )}
                    </div>
                    {destination && step.fields.length > 0 && (
                      <small>
                        Removing this step moves its fields to the {index > 0 ? "previous" : "next"}{" "}
                        step.
                      </small>
                    )}
                  </details>
                </div>
              )}
            </div>
          </section>
        );
      })}
      <button
        className={styles.addStep}
        type="button"
        disabled={readOnly || steps.length >= MAX_STEPS}
        onClick={() => {
          const step = { id: `step-${crypto.randomUUID()}`, title: "" };
          update(({ formSteps }) =>
            formSteps.length < MAX_STEPS ? { formSteps: [...formSteps, step] } : {},
          );
          setOpenStep(step.id);
          setFocusStep(step.id);
        }}
      >
        <EditorIcon name="plus" size={15} />
        Add step
      </button>
      {steps.length >= MAX_STEPS && (
        <small className={styles.empty}>The form has reached its 12-step limit.</small>
      )}
      {steps.length >= 2 && !readOnly && (
        <details className={styles.disclosure}>
          <summary>Starter example</summary>
          <small>Loading the example replaces the current fields in this form.</small>
          <button
            type="button"
            onClick={() => update(({ formSteps }) => ({ fields: exampleFormFields(formSteps) }))}
          >
            Load Name → Interests example
          </button>
        </details>
      )}
    </div>
  );
}
