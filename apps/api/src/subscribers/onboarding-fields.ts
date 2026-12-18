import type {
  FormField,
  SubscriberFieldMappings,
} from '../forms/form-rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import { canonical } from '../templates/template-design.js';

export const ONBOARDING_FORM = {
  blockId: 'subscriber-onboarding-form',
  nameFieldId: 'full-name',
  interestsFieldId: 'interests',
} as const;

type InterestOption = { id: string; label: string; archived: boolean };

export function jsonObject(
  value: Prisma.JsonValue | undefined,
): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/** Resolve saved IDs against both current and archived choices. */
export function savedInterestNames(
  metadata: Prisma.JsonValue,
  field: { id: string; options: Prisma.JsonValue } | null,
): string[] {
  if (!field || !Array.isArray(field.options)) return [];
  const selected = jsonObject(jsonObject(metadata).customFields)[field.id];
  if (!Array.isArray(selected)) return [];

  const labels = new Map<string, string>();
  for (const option of field.options) {
    const { id, label } = jsonObject(option);
    if (typeof id === 'string' && typeof label === 'string' && label.trim())
      labels.set(id, label);
  }
  return selected.flatMap((id) => {
    const label = typeof id === 'string' ? labels.get(id) : undefined;
    return label ? [label] : [];
  });
}

/** Store field definitions and write destinations in the same transaction as publishing. */
export async function mapOnboardingFields(
  tx: Prisma.TransactionClient,
  publicationId: string,
  fields: FormField[],
): Promise<SubscriberFieldMappings> {
  const mappings: SubscriberFieldMappings = {};
  if (
    fields.some(
      (field) =>
        field.id === ONBOARDING_FORM.nameFieldId && field.type === 'text',
    )
  ) {
    mappings[ONBOARDING_FORM.nameFieldId] = { kind: 'built-in', key: 'name' };
  }

  const interests = fields.find(
    (field) =>
      field.id === ONBOARDING_FORM.interestsFieldId &&
      field.type === 'multi-select',
  );
  if (!interests) return mappings;

  const key = ONBOARDING_FORM.interestsFieldId;
  const where = { publicationId_key: { publicationId, key } };
  const existing = await tx.subscriberCustomField.findUnique({
    where,
    select: { id: true, options: true },
  });
  const previous = (existing?.options ?? []) as InterestOption[];
  const active = (interests.choices ?? [])
    .filter((choice) => choice.label.trim())
    .map(({ id, label }) => ({ id, label: label.trim(), archived: false }));
  const activeIds = new Set(active.map((option) => option.id));
  const options = [
    ...active,
    ...previous
      .filter((option) => !activeIds.has(option.id))
      .map((option) => ({ ...option, archived: true })),
  ];

  const customField =
    existing && canonical(existing.options) === canonical(options)
      ? existing
      : await tx.subscriberCustomField.upsert({
          where,
          create: {
            publicationId,
            key,
            label: 'Interests',
            type: 'MULTI_SELECT',
            options,
          },
          update: { options },
          select: { id: true },
        });
  mappings[key] = { kind: 'custom', fieldId: customField.id };
  return mappings;
}
