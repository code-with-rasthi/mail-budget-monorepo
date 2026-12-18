import type { FieldError } from '../common/errors.js';
import type { PuckBlock } from '../documents/puck-document.js';

export type FieldType =
  | 'text'
  | 'email'
  | 'tel'
  | 'url'
  | 'textarea'
  | 'select'
  | 'checkbox'
  | 'multi-select';

type FormStep = { id: string; title: string; description?: string };
type FormChoice = { id: string; label: string; icon?: string };
type FormValue = string | boolean | string[];

export interface FormField {
  id: string;
  type: FieldType;
  label: string;
  showLabel?: boolean;
  placeholder: string;
  required: boolean;
  width: 'full' | 'half';
  options: string[];
  stepId?: string;
  helpText?: string;
  choices?: FormChoice[];
  minChoices?: number;
  maxChoices?: number;
}

type SubscriberFieldTarget =
  { kind: 'built-in'; key: 'name' } | { kind: 'custom'; fieldId: string };

export type SubscriberFieldMappings = Record<string, SubscriberFieldTarget>;

/** What a FormVersion stores: everything needed to render and validate the form. */
export interface FormDefinition {
  fields: FormField[];
  submitLabel: string;
  layout: string;
  theme: Record<string, unknown>;
  formMode?: 'multi-step';
  formSteps?: FormStep[];
  chipStyle?: Record<string, unknown>;
  stepButtons?: Record<string, unknown>;
  stepButtonStyle?: Record<string, unknown>;
  stepProgress?: Record<string, unknown>;
  stepHeading?: Record<string, unknown>;
  subscriberOnboarding?: { fields: SubscriberFieldMappings };
}

export const MAX_RESPONSE_LENGTH = 5000;

/** The definition held by a (validated) Form block. */
export function definitionOf(block: PuckBlock): FormDefinition {
  const p = block.props;
  return {
    fields: (p.fields as FormField[]).map(
      ({
        id,
        type,
        label,
        showLabel,
        placeholder,
        required,
        width,
        options,
        stepId,
        helpText,
        choices,
        minChoices,
        maxChoices,
      }) => ({
        id,
        type,
        label,
        ...(showLabel !== undefined && { showLabel }),
        placeholder,
        required,
        width,
        options: [...options],
        ...(p.formMode === 'multi-step' && stepId && { stepId }),
        ...(helpText && { helpText }),
        ...(type === 'multi-select' && {
          choices: choices ?? [],
          ...(minChoices !== undefined && { minChoices }),
          ...(maxChoices !== undefined && { maxChoices }),
        }),
      }),
    ),
    submitLabel: p.submitLabel as string,
    layout: p.layout as string,
    theme: (p.theme as Record<string, unknown>) ?? {},
    ...(p.chipStyle !== undefined && {
      chipStyle: p.chipStyle as Record<string, unknown>,
    }),
    ...(p.formMode === 'multi-step' && {
      formMode: 'multi-step',
      ...(p.formSteps !== undefined && {
        formSteps: p.formSteps as FormStep[],
      }),
      ...(p.stepButtons !== undefined && {
        stepButtons: p.stepButtons as Record<string, unknown>,
      }),
      ...(p.stepButtonStyle !== undefined && {
        stepButtonStyle: p.stepButtonStyle as Record<string, unknown>,
      }),
      ...(p.stepProgress !== undefined && {
        stepProgress: p.stepProgress as Record<string, unknown>,
      }),
      ...(p.stepHeading !== undefined && {
        stepHeading: p.stepHeading as Record<string, unknown>,
      }),
    }),
  };
}

/** The name shown in the inbox: the block's editor name, else "Form". */
export function formName(block: PuckBlock): string {
  const name =
    typeof block.props.name === 'string' ? block.props.name.trim() : '';
  return (name || 'Form').slice(0, 120);
}

/** Every Form block in a page document, including nested slots and zones. */
export function formBlocks(doc: unknown): PuckBlock[] {
  const found: PuckBlock[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      const node = value as { type?: unknown; props?: unknown };
      if (node.type === 'Form' && node.props && typeof node.props === 'object')
        found.push(node as PuckBlock);
      Object.values(value).forEach(visit);
    }
  };
  visit(doc);
  return found;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEL = /^[+()\d\s.-]{3,40}$/;

/**
 * Checks a response like the editor's validateInquiry, plus what a server
 * must not trust: unknown fields, wrong value types and oversized text.
 * Returns the cleaned values (trimmed; every field present) or field errors.
 */
export function checkSubmission(
  definition: FormDefinition,
  values: Record<string, unknown>,
): { values: Record<string, FormValue> } | { errors: FieldError[] } {
  const errors: FieldError[] = [];
  const err = (id: string, message: string) =>
    errors.push({ path: `values.${id}`, message });
  const known = new Set(definition.fields.map((f) => f.id));
  for (const id of Object.keys(values))
    if (!known.has(id)) err(id, 'This form has no such field');

  const clean: Record<string, FormValue> = {};
  for (const field of definition.fields) {
    const raw = values[field.id];
    const label = field.label || 'This field';
    if (field.type === 'multi-select') {
      const selected = raw ?? [];
      const choices = new Set(
        field.choices
          ?.filter((choice) => choice.label.trim())
          .map((choice) => choice.id),
      );
      const min = Math.max(field.minChoices ?? 0, field.required ? 1 : 0);
      if (
        !Array.isArray(selected) ||
        selected.some((id) => typeof id !== 'string' || !choices.has(id)) ||
        new Set(selected).size !== selected.length
      )
        err(field.id, 'Choose from the available options.');
      else if (selected.length < min)
        err(
          field.id,
          min === 1
            ? 'Choose at least one option.'
            : `Choose at least ${min} options.`,
        );
      else if (field.maxChoices && selected.length > field.maxChoices)
        err(field.id, `Choose no more than ${field.maxChoices} options.`);
      else clean[field.id] = selected as string[];
      continue;
    }
    if (field.type === 'checkbox') {
      if (raw !== undefined && typeof raw !== 'boolean')
        err(field.id, `${label} must be true or false`);
      else if (field.required && raw !== true)
        err(field.id, `${label} is required.`);
      clean[field.id] = raw === true;
      continue;
    }
    if (raw !== undefined && raw !== null && typeof raw !== 'string') {
      err(field.id, `${label} must be text`);
      continue;
    }
    const value = (raw ?? '').trim();
    if (value.length > MAX_RESPONSE_LENGTH)
      err(field.id, 'Keep this response under 5,000 characters.');
    else if (field.required && !value) err(field.id, `${label} is required.`);
    else if (value && field.type === 'email' && !EMAIL.test(value))
      err(field.id, 'Enter a valid email address.');
    else if (value && field.type === 'tel' && !TEL.test(value))
      err(field.id, 'Enter a valid phone number.');
    else if (value && field.type === 'url' && !isWebUrl(value))
      err(field.id, 'Enter a complete http:// or https:// URL.');
    else if (
      value &&
      field.type === 'select' &&
      !field.options.includes(value)
    ) {
      err(field.id, 'Choose one of the available options.');
    }
    clean[field.id] = value;
  }
  return errors.length ? { errors } : { values: clean };
}

function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !!url.hostname;
  } catch {
    return false;
  }
}
