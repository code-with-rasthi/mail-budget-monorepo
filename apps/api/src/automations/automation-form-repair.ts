import { z } from 'zod';
import { apiError } from '../common/errors.js';
import type { AutomationState, Prisma } from '../generated/prisma/client.js';
import { canonical } from '../templates/template-design.js';
import { isFormOffReason } from './automation-form-trigger.js';
import { formFieldIdSchema, type WorkflowGraph } from './workflow.schemas.js';

export const repairFormSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  formId: z.uuid().toLowerCase(),
  emailFieldId: formFieldIdSchema,
  consentFieldId: formFieldIdSchema,
});
export type RepairFormInput = z.infer<typeof repairFormSchema>;

type RepairCandidate = {
  state: AutomationState;
  offReason: string | null;
  draftGraph: Prisma.JsonValue;
  liveVersion: { graph: Prisma.JsonValue } | null;
};

export function unavailableFormGraph(row: RepairCandidate) {
  const live = row.liveVersion?.graph as WorkflowGraph | undefined;
  return row.state === 'OFF' && isFormOffReason(row.offReason) && live?.trigger.type === 'FORM_SUBMITTED' ? live : null;
}

export function repairFormGraph(row: RepairCandidate, { formId, emailFieldId, consentFieldId }: RepairFormInput): WorkflowGraph {
  const live = unavailableFormGraph(row);
  if (!live)
    throw apiError(409, 'form_repair_not_available', 'Repair is only available when a form or its fields turned this automation off');
  if (canonical(row.draftGraph) !== canonical(live))
    throw apiError(409, 'unpublished_changes', 'Resolve your unpublished changes before repairing the form');
  return { ...live, trigger: { type: 'FORM_SUBMITTED', formId, emailFieldId, consentFieldId } };
}
