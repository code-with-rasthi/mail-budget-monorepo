import { describe, expect, it } from 'vitest';
import { simulateRemainingFinish } from './automation-drain-estimate.js';
import { parseIfMatchRevision } from './automation-lifecycle.schemas.js';
import type { WorkflowGraph } from './workflow.schemas.js';

const baseGraph = (steps: WorkflowGraph['steps'], first = steps[0]?.id ?? null): WorkflowGraph => ({
  schemaVersion: 1,
  trigger: { type: 'SIGNUP' },
  audience: { type: 'EVERYONE' },
  reEntry: 'ONCE',
  first,
  steps,
});

describe('simulateRemainingFinish', () => {
  const T0 = new Date('2026-05-04T10:00:00Z'); // Monday

  it('computes exact finish time across chained waits', () => {
    const graph = baseGraph([
      { id: 'e1', type: 'EMAIL', emailRevisionId: null, next: 'w1' },
      { id: 'w1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'e2' },
      { id: 'e2', type: 'EMAIL', emailRevisionId: null, next: 'w2' },
      { id: 'w2', type: 'WAIT', amount: 3, unit: 'DAY', next: 'e3' },
      { id: 'e3', type: 'EMAIL', emailRevisionId: null, next: 'end' },
      { id: 'end', type: 'END' },
    ]);
    const res = simulateRemainingFinish(graph, 'w1', T0, 'UTC');
    expect(res).toEqual({ predictable: true, finishAt: new Date('2026-05-09T10:00:00Z') });
  });

  it('respects skipWeekends and publication timezone via computeWaitDueAt', () => {
    const graph = baseGraph([
      { id: 'w1', type: 'WAIT', amount: 5, unit: 'DAY', skipWeekends: true, next: 'end' },
      { id: 'end', type: 'END' },
    ]);
    // Mon 2026-05-04 + 5d = Sat 2026-05-09 -> shifted to Mon 2026-05-11
    const res = simulateRemainingFinish(graph, 'w1', T0, 'UTC');
    expect(res).toEqual({ predictable: true, finishAt: new Date('2026-05-11T10:00:00Z') });
  });

  it('stays predictable when both sides of a CHECK finish at the same instant', () => {
    const graph = baseGraph([
      { id: 'w1', type: 'WAIT', amount: 7, unit: 'DAY', next: 'c1' },
      { id: 'c1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'e2' },
      { id: 'e2', type: 'EMAIL', emailRevisionId: null, next: 'end' },
      { id: 'end', type: 'END' },
    ]);
    const res = simulateRemainingFinish(graph, 'w1', T0, 'UTC');
    expect(res).toEqual({ predictable: true, finishAt: new Date('2026-05-11T10:00:00Z') });
  });

  it('reports conditional_branches when CHECK branches have different remaining times', () => {
    const graph = baseGraph([
      { id: 'c1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'w2' },
      { id: 'w2', type: 'WAIT', amount: 3, unit: 'DAY', next: 'e2' },
      { id: 'e2', type: 'EMAIL', emailRevisionId: null, next: null },
    ]);
    expect(simulateRemainingFinish(graph, 'c1', T0, 'UTC')).toEqual({
      predictable: false,
      reason: 'conditional_branches',
    });
  });

  it('reports step_not_found for an unknown step id', () => {
    const graph = baseGraph([{ id: 'end', type: 'END' }]);
    expect(simulateRemainingFinish(graph, 'missing', T0, 'UTC')).toEqual({
      predictable: false,
      reason: 'step_not_found',
    });
  });
});

describe('parseIfMatchRevision', () => {
  it('accepts quoted, weak and plain positive integers', () => {
    expect(parseIfMatchRevision('"12"')).toBe(12);
    expect(parseIfMatchRevision('W/"7"')).toBe(7);
    expect(parseIfMatchRevision(' 3 ')).toBe(3);
  });

  it('rejects missing, wildcard, zero, negative or multi-tag headers', () => {
    for (const bad of [undefined, '', '*', '"0"', '"-1"', '"1", "2"', '"abc"', 'W/""']) {
      expect(() => parseIfMatchRevision(bad)).toThrow();
    }
  });
});
