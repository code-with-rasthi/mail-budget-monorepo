import { describe, expect, it } from 'vitest';
import { computeWaitChainDueAt, inspectNextStep } from './automation-next-step.js';
import type { WaitStep, WorkflowGraph } from './workflow.schemas.js';

const baseGraph = (steps: WorkflowGraph['steps'], first: string | null = steps[0]?.id ?? null): WorkflowGraph => ({
  schemaVersion: 1,
  trigger: { type: 'SIGNUP' },
  audience: { type: 'EVERYONE' },
  reEntry: 'ONCE',
  first,
  steps,
});

describe('automation-next-step', () => {
  it('walks consecutive waits to the next email and distinguishes alreadyDue', () => {
    const graph = baseGraph([
      { id: 'w1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'w2' },
      { id: 'w2', type: 'WAIT', amount: 3, unit: 'DAY', next: 'e2' },
      { id: 'e2', type: 'EMAIL', emailRevisionId: '01900000-0000-7000-8000-000000000001', next: null },
    ]);

    const fromWait = inspectNextStep(graph, 'w1');
    expect(fromWait.kind).toBe('email');
    if (fromWait.kind === 'email') {
      expect(fromWait.alreadyDue).toBe(false);
      expect(fromWait.waits.map((w) => w.id)).toEqual(['w1', 'w2']);
      expect(fromWait.email.id).toBe('e2');
    }

    const fromEmail = inspectNextStep(graph, 'e2');
    expect(fromEmail.kind).toBe('email');
    if (fromEmail.kind === 'email') {
      expect(fromEmail.alreadyDue).toBe(true);
      expect(fromEmail.waits).toEqual([]);
      expect(fromEmail.email.id).toBe('e2');
    }
  });

  it('stops at an undecided CHECK even if both branches lead to an email', () => {
    const graph = baseGraph([
      { id: 'w1', type: 'WAIT', amount: 7, unit: 'DAY', next: 'c1' },
      { id: 'c1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: 'e_yes', no: 'e_no' },
      { id: 'e_yes', type: 'EMAIL', emailRevisionId: null, next: null },
      { id: 'e_no', type: 'EMAIL', emailRevisionId: null, next: null },
    ]);

    const res = inspectNextStep(graph, 'w1');
    expect(res.kind).toBe('check');
    if (res.kind === 'check') {
      expect(res.step.id).toBe('c1');
      expect(res.waits.map((w) => w.id)).toEqual(['w1']);
    }
  });

  it('stops at ADD_TAG and END', () => {
    const graph = baseGraph([
      { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', next: 't1' },
      { id: 't1', type: 'ADD_TAG', tagId: '01900000-0000-7000-8000-000000000002', next: 'e1' },
      { id: 'e1', type: 'EMAIL', emailRevisionId: null, next: 'end' },
      { id: 'end', type: 'END' },
    ]);

    expect(inspectNextStep(graph, 'w1')).toMatchObject({ kind: 'tag', step: { id: 't1' } });
    expect(inspectNextStep(graph, 'end')).toMatchObject({ kind: 'end', step: { id: 'end' } });
    expect(inspectNextStep(graph, null)).toEqual({ kind: 'end', waits: [], step: null });
  });

  it('computes chained waits across DST spring-forward and respects stored first-wait metadata', () => {
    // 2026-03-08 is US DST spring-forward in America/New_York (02:00 jumps to 03:00).
    const w1: WaitStep = {
      id: 'w1',
      type: 'WAIT',
      amount: 1,
      unit: 'DAY',
      localTime: '02:30',
      useReaderTimezone: true,
      next: 'w2',
    };
    const w2: WaitStep = {
      id: 'w2',
      type: 'WAIT',
      amount: 2,
      unit: 'DAY',
      localTime: '09:00',
      useReaderTimezone: true,
      next: null,
    };

    const unstarted = computeWaitChainDueAt({
      waits: [w1],
      firstWaitExecution: null,
      lastCompletedAt: new Date('2026-03-07T15:00:00.000Z'),
      enteredAt: new Date('2026-03-07T14:00:00.000Z'),
      publicationTimezone: 'America/New_York',
    });
    // Nonexistent 02:30 on 2026-03-08 moves forward to 03:00 EDT = 07:00Z.
    expect(unstarted).toEqual({
      dueAt: new Date('2026-03-08T07:00:00.000Z'),
      timeZone: 'America/New_York',
      timeZoneSource: 'publication',
    });

    // When w1 is already persisted, changing publication timezone later does not move w1,
    // while chained unstarted w2 uses the current publication timezone.
    const started = computeWaitChainDueAt({
      waits: [w1],
      firstWaitExecution: {
        dueAt: new Date('2026-03-08T07:00:00.000Z'),
        metadata: { timeZone: 'America/New_York', timeZoneSource: 'publication' },
      },
      lastCompletedAt: null,
      enteredAt: new Date('2026-03-07T14:00:00.000Z'),
      publicationTimezone: 'Europe/London',
    });
    expect(started).toEqual({
      dueAt: new Date('2026-03-08T07:00:00.000Z'),
      timeZone: 'America/New_York',
      timeZoneSource: 'publication',
    });

    const chained = computeWaitChainDueAt({
      waits: [w1, w2],
      firstWaitExecution: {
        dueAt: new Date('2026-03-08T07:00:00.000Z'),
        metadata: { timeZone: 'America/New_York', timeZoneSource: 'publication' },
      },
      lastCompletedAt: null,
      enteredAt: new Date('2026-03-07T14:00:00.000Z'),
      publicationTimezone: 'America/New_York',
    });
    // 2 days after 2026-03-08 in EDT at 09:00 = 2026-03-10T13:00:00.000Z.
    expect(chained).toEqual({
      dueAt: new Date('2026-03-10T13:00:00.000Z'),
      timeZone: 'America/New_York',
      timeZoneSource: 'publication',
    });
  });

  it('falls back to UTC when publication timezone is missing', () => {
    const w: WaitStep = {
      id: 'w1',
      type: 'WAIT',
      amount: 1,
      unit: 'DAY',
      localTime: '09:00',
      useReaderTimezone: true,
      next: null,
    };
    const res = computeWaitChainDueAt({
      waits: [w],
      firstWaitExecution: null,
      lastCompletedAt: null,
      enteredAt: new Date('2026-05-01T10:00:00.000Z'),
      publicationTimezone: null,
    });
    expect(res).toEqual({
      dueAt: new Date('2026-05-02T09:00:00.000Z'),
      timeZone: 'UTC',
      timeZoneSource: 'utc',
    });
  });
});
