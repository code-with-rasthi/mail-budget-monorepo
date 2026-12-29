import type { AutomationState } from '../generated/prisma/client.js';

/** Turning an automation off on purpose is not an error state that needs attention. */
export const MANUAL_OFF_REASONS = new Set(['manual_finish', 'manual_stop']);

export interface AttentionGuidance {
  summary: string;
  action: string;
}

export interface AttentionItem extends AttentionGuidance {
  kind: 'OFF' | 'HOLD' | 'FAILURE';
  code: string;
  count: number | null;
}

export interface AutomationAttention {
  reason: string;
  summary: string;
  action: string;
  items: AttentionItem[];
}

const ATTENTION_DESCRIPTIONS: Record<string, AttentionGuidance> = {
  // Non-manual off reasons (form trigger became unavailable)
  form_removed: {
    summary: 'This automation turned off because its trigger form was removed from your website.',
    action: 'Publish the form again or pick a replacement live form using Repair form.',
  },
  form_page_deleted: {
    summary: 'This automation turned off because the website page holding its trigger form was deleted.',
    action: 'Pick another live form using Repair form to turn this automation back on.',
  },
  form_fields_changed: {
    summary: 'This automation turned off because the email or consent checkbox field on its trigger form changed or was removed.',
    action: 'Map the form’s current email and consent fields using Repair form.',
  },
  form_onboarding_not_allowed: {
    summary: 'This automation turned off because its trigger form was changed into a subscriber onboarding form.',
    action: 'Choose a different live form using Repair form.',
  },
  form_unavailable: {
    summary: 'This automation turned off because its trigger form is no longer available.',
    action: 'Choose a live replacement form using Repair form to turn this automation back on.',
  },

  // Check hold reasons (active runs paused at a CHECK step)
  plan_not_found: {
    summary: 'Some readers are held at a paid-plan check because the selected plan was deleted.',
    action: 'Take held readers out from the Readers list, and update the check step in your draft before publishing a new version.',
  },
  segment_not_found: {
    summary: 'Some readers are held at a segment check because the selected segment was deleted.',
    action: 'Take held readers out from the Readers list, and update the check step in your draft before publishing a new version.',
  },
  segment_not_ready: {
    summary: 'Some readers are held at a segment check because the segment has not finished calculating yet.',
    action: 'Wait for the segment to finish calculating; held readers will continue automatically.',
  },
  open_tracking_off: {
    summary: 'Some readers are held at an open check because open tracking was off when the email was sent.',
    action: 'Take held readers out from the Readers list, and turn open tracking on in Email Settings for future sends.',
  },
  click_tracking_off: {
    summary: 'Some readers are held at a click check because click tracking was off when the email was sent.',
    action: 'Take held readers out from the Readers list, and turn click tracking on in Email Settings for future sends.',
  },
  open_tracking_interrupted: {
    summary: 'Some readers are held at an open check because open tracking was interrupted after the email was sent.',
    action: 'Wait if delayed open events are still arriving, or take held readers out from the Readers list.',
  },
  click_tracking_interrupted: {
    summary: 'Some readers are held at a click check because click tracking was interrupted after the email was sent.',
    action: 'Wait if delayed click events are still arriving, or take held readers out from the Readers list.',
  },
  engagement_check_unavailable: {
    summary: 'Some readers are held at an open or click check because its email or wait record is unavailable.',
    action: 'Take held readers out from the Readers list and review the check step in your workflow.',
  },

  // Sending hold reasons (active runs paused at an EMAIL step)
  dispatch_disabled: {
    summary: 'Automated email sending is currently paused by the platform.',
    action: 'No action needed; held emails will go out once automated sending is enabled.',
  },
  emails_paused: {
    summary: 'Automated emails are held because email sending is paused on your Publinn plan.',
    action: 'Check your Publinn plan and billing status; emails will resume automatically once sending is active again.',
  },
  sender_required: {
    summary: 'Automated emails are held because your publication does not have a valid sender name and address.',
    action: 'Set a sender name and address in Email Settings; held emails will retry automatically.',
  },
  mailing_address_required: {
    summary: 'Automated emails are held because your publication is missing its required physical mailing address.',
    action: 'Add your mailing address in Email Settings; held emails will retry automatically.',
  },
  email_unavailable: {
    summary: 'Automated emails are held because email delivery is not configured on this server.',
    action: 'Contact support; held emails will retry once email delivery is available.',
  },
  render_unavailable: {
    summary: 'Automated emails are held because the email renderer could not build the email right now.',
    action: 'No action needed yet; the system retries automatically. Contact support if this continues.',
  },
  address_not_in_email: {
    summary: 'Automated emails are held because the rendered email no longer includes your current mailing address.',
    action: 'Update the email to include your current mailing address and publish the change for unsent readers, or restore your mailing address in Email Settings.',
  },
  unsubscribe_link_missing: {
    summary: 'Automated emails are held because the rendered email is missing a working unsubscribe link.',
    action: 'Add an unsubscribe link to the email and publish the change for unsent readers.',
  },
  provider_unavailable: {
    summary: 'Automated emails are held because the email provider rejected the sending account or credentials.',
    action: 'Contact support; held emails will retry once the email provider accepts mail again.',
  },

  // Failure reasons (terminal FAILED enrollments)
  send_unknown: {
    summary: 'Some readers stopped because their last email had an unknown delivery outcome after handoff.',
    action: 'Do not resend automatically so readers are not emailed twice; check with the reader or your email provider logs if needed.',
  },
  send_failed: {
    summary: 'Some readers stopped because an email failed to send after all automatic retries.',
    action: 'Check your email settings and provider status; affected readers are no longer in this automation.',
  },
  send_rejected: {
    summary: 'Some readers stopped because the email provider rejected the message.',
    action: 'Review the email content and sender settings before sending to these readers again.',
  },
  cannot_render: {
    summary: 'Some readers stopped because one of the emails could not be rendered.',
    action: 'Open the email in the editor, fix the broken content, and publish an updated version.',
  },
  email_not_found: {
    summary: 'Some readers stopped because an email step’s saved content could not be found.',
    action: 'Open the email step, save its content again, and publish a new version.',
  },
  hold_expired: {
    summary: 'Some readers stopped because their email stayed held for more than 72 hours.',
    action: 'Resolve the underlying sending issue so current and future readers are not blocked.',
  },
  tag_not_found: {
    summary: 'Some readers stopped because a tag used by an Add tag step was deleted.',
    action: 'Choose an existing tag in the Add tag step and publish a new version.',
  },
  step_not_found: {
    summary: 'Some readers stopped because a step referenced in this workflow version could not be found.',
    action: 'Review the workflow steps and publish a corrected version.',
  },
  execution_error: {
    summary: 'Some readers stopped because of an unexpected error after all retries.',
    action: 'Contact support if this keeps happening.',
  },
  not_handed_over: {
    summary: 'Some readers stopped because sending stalled before handing the email to the provider.',
    action: 'Add affected readers manually if they should still receive the rest of this automation.',
  },
};

const FALLBACK_GUIDANCE: AttentionGuidance = {
  summary: 'This automation needs attention.',
  action: 'Review the automation details and readers list to resolve the issue.',
};

export function attentionOffReason(offReason: string | null): string | null {
  return offReason !== null && !MANUAL_OFF_REASONS.has(offReason) ? offReason : null;
}

export function describeAttentionReason(code: string): AttentionGuidance {
  return ATTENTION_DESCRIPTIONS[code] ?? FALLBACK_GUIDANCE;
}

export function buildAutomationAttention(input: {
  state: AutomationState;
  offReason: string | null;
  holds: readonly { reason: string; count: number }[];
  failures: readonly { reason: string | null; count: number }[];
}): { attentionReason: string | null; attention: AutomationAttention | null } {
  if (input.state === 'DRAFT') return { attentionReason: null, attention: null };

  const items: AttentionItem[] = [];
  const off = attentionOffReason(input.offReason);
  if (off) {
    items.push({ kind: 'OFF', code: off, count: null, ...describeAttentionReason(off) });
  }

  const sortedHolds = input.holds
    .filter((entry) => entry.count > 0)
    .toSorted((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  for (const { reason, count } of sortedHolds) {
    items.push({ kind: 'HOLD', code: reason, count, ...describeAttentionReason(reason) });
  }

  const sortedFailures = input.failures
    .filter((entry) => entry.count > 0)
    .map(({ reason, count }) => ({ code: reason ?? 'execution_error', count }))
    .toSorted((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  for (const { code, count } of sortedFailures) {
    items.push({ kind: 'FAILURE', code, count, ...describeAttentionReason(code) });
  }

  if (!items.length) return { attentionReason: null, attention: null };
  const primary = items[0];
  return {
    attentionReason: primary.code,
    attention: {
      reason: primary.code,
      summary: primary.summary,
      action: primary.action,
      items,
    },
  };
}

export function hasAutomationAttention(input: {
  offReason: string | null;
  holdCount: number;
  failedCount: number;
}): boolean {
  return attentionOffReason(input.offReason) !== null || input.holdCount > 0 || input.failedCount > 0;
}
