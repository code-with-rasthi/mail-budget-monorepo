import { describe, expect, it } from 'vitest';
import {
  attentionOffReason,
  buildAutomationAttention,
  describeAttentionReason,
  hasAutomationAttention,
} from './automation-attention.js';

const ALL_OFF_REASONS = [
  'form_removed',
  'form_page_deleted',
  'form_fields_changed',
  'form_onboarding_not_allowed',
  'form_unavailable',
] as const;

const ALL_HOLD_REASONS = [
  'plan_not_found',
  'segment_not_found',
  'segment_not_ready',
  'open_tracking_off',
  'click_tracking_off',
  'open_tracking_interrupted',
  'click_tracking_interrupted',
  'engagement_check_unavailable',
  'dispatch_disabled',
  'emails_paused',
  'sender_required',
  'mailing_address_required',
  'email_unavailable',
  'render_unavailable',
  'address_not_in_email',
  'unsubscribe_link_missing',
  'provider_unavailable',
] as const;

const ALL_FAILURE_REASONS = [
  'send_unknown',
  'send_failed',
  'send_rejected',
  'cannot_render',
  'email_not_found',
  'hold_expired',
  'tag_not_found',
  'step_not_found',
  'execution_error',
  'not_handed_over',
] as const;

describe('automation-attention', () => {
  it('treats manual turn-off reasons as not needing attention', () => {
    expect(attentionOffReason('manual_finish')).toBeNull();
    expect(attentionOffReason('manual_stop')).toBeNull();
    expect(attentionOffReason(null)).toBeNull();
    expect(hasAutomationAttention({ offReason: 'manual_stop', holdCount: 0, failedCount: 0 })).toBe(false);
    expect(
      buildAutomationAttention({ state: 'OFF', offReason: 'manual_finish', holds: [], failures: [] }),
    ).toEqual({ attentionReason: null, attention: null });
  });

  it('returns null attention for drafts even if counts were supplied', () => {
    expect(
      buildAutomationAttention({
        state: 'DRAFT',
        offReason: 'form_removed',
        holds: [{ reason: 'plan_not_found', count: 2 }],
        failures: [{ reason: 'send_unknown', count: 1 }],
      }),
    ).toEqual({ attentionReason: null, attention: null });
  });

  it('provides distinct plain-English summary and action for every off, hold and failure reason', () => {
    const fallback = describeAttentionReason('unrecognized_future_code');
    for (const code of [...ALL_OFF_REASONS, ...ALL_HOLD_REASONS, ...ALL_FAILURE_REASONS]) {
      const guidance = describeAttentionReason(code);
      expect(guidance.summary.length).toBeGreaterThan(15);
      expect(guidance.action.length).toBeGreaterThan(15);
      expect(guidance).not.toEqual(fallback);
    }
  });

  it('orders attention items OFF -> HOLD (by count) -> FAILURE (by count) and exposes send_unknown', () => {
    const result = buildAutomationAttention({
      state: 'OFF',
      offReason: 'form_removed',
      holds: [
        { reason: 'segment_not_found', count: 2 },
        { reason: 'plan_not_found', count: 5 },
      ],
      failures: [
        { reason: 'tag_not_found', count: 1 },
        { reason: 'send_unknown', count: 3 },
      ],
    });
    expect(result.attentionReason).toBe('form_removed');
    expect(result.attention?.items.map((i) => `${i.kind}:${i.code}:${i.count}`)).toEqual([
      'OFF:form_removed:null',
      'HOLD:plan_not_found:5',
      'HOLD:segment_not_found:2',
      'FAILURE:send_unknown:3',
      'FAILURE:tag_not_found:1',
    ]);
    expect(result.attention?.summary).toBe(describeAttentionReason('form_removed').summary);
    expect(result.attention?.action).toBe(describeAttentionReason('form_removed').action);
  });

  it('surfaces failures (including send_unknown) when there are no holds or off reasons', () => {
    const result = buildAutomationAttention({
      state: 'ON',
      offReason: null,
      holds: [],
      failures: [{ reason: 'send_unknown', count: 2 }],
    });
    expect(result.attentionReason).toBe('send_unknown');
    expect(result.attention).toMatchObject({
      reason: 'send_unknown',
      summary: describeAttentionReason('send_unknown').summary,
      action: describeAttentionReason('send_unknown').action,
      items: [{ kind: 'FAILURE', code: 'send_unknown', count: 2 }],
    });
    expect(hasAutomationAttention({ offReason: null, holdCount: 0, failedCount: 2 })).toBe(true);
  });
});
