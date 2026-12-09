import type { FieldError } from '../common/errors.js';
import type { PuckBlock } from '../documents/puck-document.js';

export type FieldType =
  'text' | 'email' | 'tel' | 'url' | 'textarea' | 'select' | 'checkbox';

export interface FormField {
  id: string;
  type: FieldType;
  label: string;
  placeholder: string;
  required: boolean;
  width: 'full' | 'half';
  options: string[];
}

/** What a FormVersion stores: everything needed to render and validate the form. */
export interface FormDefinition {
  fields: FormField[];
  submitLabel: string;
  layout: string;
  theme: Record<string, unknown>;
}

export const MAX_RESPONSE_LENGTH = 5000;

/** The definition held by a (validated) Form block. */
export function definitionOf(block: PuckBlock): FormDefinition {
  const p = block.props;
  return {
    fields: (p.fields as FormField[]).map(
      ({ id, type, label, placeholder, required, width, options }) => ({
        id,
        type,
        label,
        placeholder,
        required,
        width,
        options: [...options],
      }),
    ),
    submitLabel: p.submitLabel as string,
    layout: p.layout as string,
    theme: (p.theme as Record<string, unknown>) ?? {},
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
): { values: Record<string, string | boolean> } | { errors: FieldError[] } {
  const errors: FieldError[] = [];
  const err = (id: string, message: string) =>
    errors.push({ path: `values.${id}`, message });
  const known = new Set(definition.fields.map((f) => f.id));
  for (const id of Object.keys(values))
    if (!known.has(id)) err(id, 'This form has no such field');

  const clean: Record<string, string | boolean> = {};
  for (const field of definition.fields) {
    const raw = values[field.id];
    const label = field.label || 'This field';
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
