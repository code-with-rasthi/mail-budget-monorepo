import { describe, expect, it, vi } from 'vitest';
import { AutomationActivationService, triggerResourceIdOf } from './automation-activation.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AutomationDraftsService } from './automation-drafts.service.js';
import type { AutomationEmailChecksService } from './automation-email-checks.service.js';
import type { AutomationReadinessService } from './automation-readiness.service.js';

describe('AutomationActivationService (unit)', () => {
  it('enforces posts.publish before opening any transaction or command', async () => {
    const tx = vi.fn();
    const prisma = { $transaction: tx } as unknown as PrismaService;
    const service = new AutomationActivationService(
      prisma,
      {} as AutomationDraftsService,
      {} as AutomationReadinessService,
      {} as AutomationEmailChecksService,
      () => new Date('2026-01-01T00:00:00Z'),
    );

    await expect(
      service.activate(
        { publicationId: '01900000-0000-7000-8000-000000000001', userId: '01900000-0000-7000-8000-000000000002', role: 'WRITER' },
        '01900000-0000-7000-8000-000000000003',
        'key-1',
        {
          expectedRevision: 1,
          confirmationId: '01900000-0000-7000-8000-000000000004',
          audience: 'FUTURE',
        },
      ),
    ).rejects.toMatchObject({ response: { code: 'forbidden' } });
    await expect(
      service.repairForm(
        { publicationId: '01900000-0000-7000-8000-000000000001', userId: '01900000-0000-7000-8000-000000000002', role: 'WRITER' },
        '01900000-0000-7000-8000-000000000003',
        'key-2',
        {
          expectedRevision: 1,
          formId: '01900000-0000-7000-8000-000000000005',
          emailFieldId: 'f_email',
          consentFieldId: 'f_consent',
        },
      ),
    ).rejects.toMatchObject({ response: { code: 'forbidden' } });
    expect(tx).not.toHaveBeenCalled();
  });

  it('extracts typed triggerResourceId for every trigger kind', () => {
    const id = '01900000-0000-7000-8000-000000000099';
    const post = '01900000-0000-7000-8000-000000000088';
    expect(triggerResourceIdOf({ type: 'SIGNUP' })).toBeNull();
    expect(triggerResourceIdOf({ type: 'QUIET', days: 30 })).toBeNull();
    expect(triggerResourceIdOf({ type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' })).toBeNull();
    expect(triggerResourceIdOf({ type: 'PAYMENT_PROBLEM' })).toBeNull();
    expect(triggerResourceIdOf({ type: 'FREE_OPEN_THRESHOLD', count: 5 })).toBeNull();
    expect(triggerResourceIdOf({ type: 'FORM_SUBMITTED', formId: id })).toBe(id);
    expect(triggerResourceIdOf({ type: 'SEGMENT_JOINED', segmentId: id })).toBe(id);
    expect(triggerResourceIdOf({ type: 'STARTS_PAYING', planId: id })).toBe(id);
    expect(triggerResourceIdOf({ type: 'STOPS_PAYING', planId: null })).toBeNull();
    expect(triggerResourceIdOf({ type: 'LINK_CLICKED', url: 'https://example.com', sendId: id, postId: post })).toBe(id);
    expect(triggerResourceIdOf({ type: 'LINK_CLICKED', url: 'https://example.com', sendId: null, postId: post })).toBe(post);
  });
});
