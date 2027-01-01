import type { AutomationState, Prisma } from '../generated/prisma/client.js';

/** A failed run never goes on, so it only asks for attention for a while. The totals keep it. */
const FAILURE_ATTENTION_MS = 30 * 24 * 60 * 60_000;

/** Turning an automation off on purpose is not an error state that needs attention. */
const MANUAL_OFF_REASONS = new Set(['manual_finish', 'manual_stop']);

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

/** Every reason that `automations.off_reason`, `hold_reason` and `reason` of a failed run can have. */
export const ATTENTION_REASONS: Record<string, AttentionGuidance> = {
  // Why it turned itself off
  form_removed: {
    summary: 'This automation turned off because its form was removed from your website.',
    action: 'Choose a live form with Repair form to turn it back on.',
  },
  form_page_deleted: {
    summary: 'This automation turned off because the page with its form was deleted.',
    action: 'Choose a live form with Repair form to turn it back on.',
  },
  form_fields_changed: {
    summary: 'This automation turned off because the email field or the checkbox on its form changed.',
    action: 'Choose the form’s current fields with Repair form to turn it back on.',
  },
  form_onboarding_not_allowed: {
    summary: 'This automation turned off because its form became a signup form.',
    action: 'Choose another live form with Repair form to turn it back on.',
  },
  form_unavailable: {
    summary: 'This automation turned off because its form is no longer available.',
    action: 'Choose a live form with Repair form to turn it back on.',
  },
  // Runs held at a check
  plan_not_found: {
    summary: 'Some readers are held at a check because its paid plan was deleted.',
    action: 'Take these readers out. For new readers, choose another plan in the check and publish the change.',
  },
  segment_not_found: {
    summary: 'Some readers are held at a check because its segment was deleted.',
    action: 'Take these readers out. For new readers, choose another segment in the check and publish the change.',
  },
  segment_not_ready: {
    summary: 'Some readers are held at a check because its segment is still being calculated.',
    action: 'You don’t need to do anything. They go on within an hour after the segment is ready.',
  },
  open_tracking_off: {
    summary: 'Some readers are held because a check asks about opens, but their email was sent with open tracking off.',
    action: 'Take these readers out. For later emails, turn open tracking on in Email settings.',
  },
  click_tracking_off: {
    summary: 'Some readers are held because a check asks about clicks, but their email was sent with click tracking off.',
    action: 'Take these readers out. For later emails, turn click tracking on in Email settings.',
  },
  open_tracking_interrupted: {
    summary: 'Some readers are held because opens may have been missed after their email was sent.',
    action: 'They go on if an open still comes in. Otherwise, take them out. Check that open tracking is on in Email settings.',
  },
  click_tracking_interrupted: {
    summary: 'Some readers are held because clicks may have been missed after their email was sent.',
    action: 'They go on if a click still comes in. Otherwise, take them out. Check that click tracking is on in Email settings.',
  },
  engagement_check_unavailable: {
    summary: 'Some readers are held because a check can’t find the email or the wait it is about.',
    action: 'Take these readers out and review the check.',
  },
  // Runs held at an email
  dispatch_disabled: {
    summary: 'Publinn has paused sending for all automations.',
    action: 'You don’t need to do anything. Emails go out when sending is back on.',
  },
  emails_paused: {
    summary: 'Emails are held because your Publinn plan doesn’t allow sending right now.',
    action: 'Check your plan and billing within 72 hours. After that, these readers don’t go on.',
  },
  sender_required: {
    summary: 'Emails are held because your sender details aren’t complete.',
    action: 'Complete them in Email settings within 72 hours. After that, these readers don’t go on.',
  },
  mailing_address_required: {
    summary: 'Emails are held because your mailing address is missing.',
    action: 'Add it in Email settings within 72 hours. After that, these readers don’t go on.',
  },
  email_unavailable: {
    summary: 'Emails are held because Publinn can’t send email right now.',
    action: 'Contact support if this doesn’t change soon.',
  },
  render_unavailable: {
    summary: 'An email is held because it couldn’t be prepared for sending.',
    action: 'We keep trying. Contact support if this doesn’t change soon.',
  },
  address_not_in_email: {
    summary: 'An email is held because it doesn’t show your current mailing address.',
    action: 'Add the address to the email and publish the change for unsent emails too, within 72 hours.',
  },
  unsubscribe_link_missing: {
    summary: 'An email is held because it has no working unsubscribe link.',
    action: 'Add the link to the email and publish the change for unsent emails too, within 72 hours.',
  },
  provider_unavailable: {
    summary: 'Emails are held because our email provider isn’t accepting them.',
    action: 'We keep trying. Contact support if this doesn’t change soon.',
  },
  // Runs that failed. They never go on, and these readers can’t be added again
  send_unknown: {
    summary: 'Some readers stopped because we can’t tell whether their last email arrived.',
    action: 'We don’t send it again, so nobody gets it twice. If it matters, ask the reader.',
  },
  send_failed: {
    summary: 'Some readers stopped because an email couldn’t be sent after several tries.',
    action: 'Contact support if this happens again.',
  },
  send_rejected: {
    summary: 'Some readers stopped because our email provider refused an email.',
    action: 'Check that email’s subject, content and sender, and send yourself a test.',
  },
  cannot_render: {
    summary: 'Some readers stopped because an email couldn’t be built.',
    action: 'Open the email, fix or remove what is broken, and publish the change.',
  },
  email_not_found: {
    summary: 'Some readers stopped because an email has no saved content.',
    action: 'Open the email, save it again, and publish the change.',
  },
  hold_expired: {
    summary: 'Some readers stopped because their email was held for more than 72 hours.',
    action: 'Fix what stopped the emails, so this doesn’t happen to other readers.',
  },
  tag_not_found: {
    summary: 'Some readers stopped because a tag that this automation adds was deleted.',
    action: 'Choose another tag in that step and publish the change.',
  },
  step_not_found: {
    summary: 'Some readers stopped because their next step doesn’t exist any more.',
    action: 'Review the steps and publish the change.',
  },
  execution_error: {
    summary: 'Some readers stopped because of an unexpected error.',
    action: 'Contact support if this happens again.',
  },
};

const FALLBACK_GUIDANCE: AttentionGuidance = {
  summary: 'This automation needs attention.',
  action: 'Look at the readers inside. Contact support if you can’t see what is wrong.',
};

/** Runs that failed in the last 30 days, by automation and reason. */
export async function recentFailures(
  db: Prisma.TransactionClient,
  publicationId: string,
  automationIds: string[],
  now: Date,
): Promise<(automationId: string) => { reason: string | null; count: number }[]> {
  const rows = automationIds.length
    ? await db.automationEnrollment.groupBy({
        by: ['automationId', 'reason'],
        where: {
          publicationId,
          automationId: { in: automationIds },
          status: 'FAILED',
          endedAt: { gt: new Date(now.getTime() - FAILURE_ATTENTION_MS) },
        },
        _count: true,
      })
    : [];
  return (automationId) =>
    rows.filter((row) => row.automationId === automationId).map(({ reason, _count: count }) => ({ reason, count }));
}

export function attentionOffReason(offReason: string | null): string | null {
  return offReason !== null && !MANUAL_OFF_REASONS.has(offReason) ? offReason : null;
}

export function describeAttentionReason(code: string): AttentionGuidance {
  return ATTENTION_REASONS[code] ?? FALLBACK_GUIDANCE;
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
