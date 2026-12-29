import { describe, expect, it } from 'vitest';
import {
  computeRateMetric,
  monthComparisonWindows,
  pickWeakestStep,
  reachableEmailStepIds,
  roundRate,
} from './automation-metrics.js';
import type { WorkflowGraph } from './workflow.schemas.js';

describe('automation-metrics', () => {
  describe('roundRate', () => {
    it('rounds once to one decimal and avoids -0', () => {
      expect(roundRate(66.666666)).toBe(66.7);
      expect(roundRate(33.333333)).toBe(33.3);
      expect(roundRate(-0.04)).toBe(0);
      expect(Object.is(roundRate(-0.04), -0)).toBe(false);
    });
  });

  describe('monthComparisonWindows', () => {
    it('computes half-open current and previous windows in UTC mid-month', () => {
      const asOf = new Date('2026-06-15T12:00:00.000Z');
      const w = monthComparisonWindows(asOf, 'UTC');
      expect(w.timeZone).toBe('UTC');
      expect(w.currentStart.toISOString()).toBe('2026-06-01T00:00:00.000Z');
      expect(w.currentEnd.toISOString()).toBe('2026-06-15T12:00:00.001Z');
      expect(w.previousStart.toISOString()).toBe('2026-05-01T00:00:00.000Z');
      expect(w.previousEnd.toISOString()).toBe('2026-05-15T12:00:00.001Z');
    });

    it('clamps the 31st against a shorter previous month to the full previous month without overlap', () => {
      const mar31 = monthComparisonWindows(new Date('2026-03-31T15:30:00.000Z'), 'UTC');
      expect(mar31.currentStart.toISOString()).toBe('2026-03-01T00:00:00.000Z');
      expect(mar31.previousStart.toISOString()).toBe('2026-02-01T00:00:00.000Z');
      expect(mar31.previousEnd.toISOString()).toBe('2026-03-01T00:00:00.000Z');

      const may31 = monthComparisonWindows(new Date('2026-05-31T08:00:00.000Z'), 'UTC');
      expect(may31.currentStart.toISOString()).toBe('2026-05-01T00:00:00.000Z');
      expect(may31.previousStart.toISOString()).toBe('2026-04-01T00:00:00.000Z');
      expect(may31.previousEnd.toISOString()).toBe('2026-05-01T00:00:00.000Z');
    });

    it('respects leap-year February 29 vs non-leap-year March 29', () => {
      const leap = monthComparisonWindows(new Date('2024-03-29T10:00:00.000Z'), 'UTC');
      expect(leap.previousEnd.toISOString()).toBe('2024-02-29T10:00:00.001Z');

      const nonLeap = monthComparisonWindows(new Date('2026-03-29T10:00:00.000Z'), 'UTC');
      expect(nonLeap.previousEnd.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    });

    it('wraps January to December of the previous year', () => {
      const jan = monthComparisonWindows(new Date('2026-01-10T09:00:00.000Z'), 'UTC');
      expect(jan.currentStart.toISOString()).toBe('2026-01-01T00:00:00.000Z');
      expect(jan.previousStart.toISOString()).toBe('2025-12-01T00:00:00.000Z');
      expect(jan.previousEnd.toISOString()).toBe('2025-12-10T09:00:00.001Z');
    });

    it('handles publication timezone month edges and DST spring-forward / fall-back', () => {
      // 2026-03-01T04:59:59.999Z is still Feb 28 23:59:59.999 EST in America/New_York
      const stillFeb = monthComparisonWindows(new Date('2026-03-01T04:59:59.999Z'), 'America/New_York');
      expect(stillFeb.timeZone).toBe('America/New_York');
      expect(stillFeb.currentStart.toISOString()).toBe('2026-02-01T05:00:00.000Z');
      expect(stillFeb.previousStart.toISOString()).toBe('2026-01-01T05:00:00.000Z');

      // 2026-03-01T05:00:00.000Z is Mar 1 00:00:00.000 EST
      const mar1 = monthComparisonWindows(new Date('2026-03-01T05:00:00.000Z'), 'America/New_York');
      expect(mar1.currentStart.toISOString()).toBe('2026-03-01T05:00:00.000Z');
      expect(mar1.previousStart.toISOString()).toBe('2026-02-01T05:00:00.000Z');
      expect(mar1.previousEnd.toISOString()).toBe('2026-02-01T05:00:00.001Z');

      // DST spring-forward: Apr 8 02:30 EDT -> Mar 8 02:30 does not exist -> moves forward to Mar 8 03:00 EDT (07:00Z)
      const springGap = monthComparisonWindows(new Date('2026-04-08T06:30:00.000Z'), 'America/New_York');
      expect(springGap.currentStart.toISOString()).toBe('2026-04-01T04:00:00.000Z');
      expect(springGap.previousStart.toISOString()).toBe('2026-03-01T05:00:00.000Z');
      expect(springGap.previousEnd.toISOString()).toBe('2026-03-08T07:00:00.001Z');

      // DST fall-back: Dec 1 01:30 EST -> Nov 1 01:30 repeats -> picks first occurrence (01:30 EDT = 05:30Z)
      const fallRepeat = monthComparisonWindows(new Date('2026-12-01T06:30:00.000Z'), 'America/New_York');
      expect(fallRepeat.currentStart.toISOString()).toBe('2026-12-01T05:00:00.000Z');
      expect(fallRepeat.previousStart.toISOString()).toBe('2026-11-01T04:00:00.000Z');
      expect(fallRepeat.previousEnd.toISOString()).toBe('2026-11-01T05:30:00.001Z');
    });
  });

  describe('computeRateMetric', () => {
    it('distinguishes measured zero from no_deliveries, tracking_off and tracking_interrupted', () => {
      expect(computeRateMetric({ delivered: 0, eligible: 0, hit: 0, untracked: 0, incomplete: 0 })).toEqual({
        count: 0,
        eligibleDelivered: 0,
        rate: null,
        rawRate: null,
        unavailableReason: 'no_deliveries',
      });
      expect(computeRateMetric({ delivered: 5, eligible: 0, hit: 0, untracked: 5, incomplete: 0 })).toEqual({
        count: null,
        eligibleDelivered: 0,
        rate: null,
        rawRate: null,
        unavailableReason: 'tracking_off',
      });
      expect(computeRateMetric({ delivered: 5, eligible: 0, hit: 0, untracked: 2, incomplete: 3 })).toEqual({
        count: null,
        eligibleDelivered: 0,
        rate: null,
        rawRate: null,
        unavailableReason: 'tracking_interrupted',
      });
      expect(computeRateMetric({ delivered: 5, eligible: 5, hit: 0, untracked: 0, incomplete: 0 })).toEqual({
        count: 0,
        eligibleDelivered: 5,
        rate: 0,
        rawRate: 0,
        unavailableReason: null,
      });
      expect(computeRateMetric({ delivered: 5, eligible: 3, hit: 2, untracked: 1, incomplete: 1 })).toEqual({
        count: 2,
        eligibleDelivered: 3,
        rate: 66.7,
        rawRate: (200) / 3,
        unavailableReason: null,
      });
    });
  });

  describe('pickWeakestStep', () => {
    it('requires at least two editable comparable tracked steps with deliveries', () => {
      expect(
        pickWeakestStep([
          { stepId: 'e1', ordinal: 1, subject: 'One', editable: true, openRate: 50, rawOpenRate: 50, openEligibleDelivered: 2 },
          { stepId: 'e2', ordinal: 2, subject: 'Two', editable: false, openRate: 10, rawOpenRate: 10, openEligibleDelivered: 5 },
        ]),
      ).toEqual({ weakestStep: null, reason: 'not_enough_comparable_steps' });

      expect(
        pickWeakestStep([
          { stepId: 'e1', ordinal: 1, subject: 'One', editable: true, openRate: 50, rawOpenRate: 50, openEligibleDelivered: 2 },
          { stepId: 'e2', ordinal: 2, subject: 'Two', editable: true, openRate: null, rawOpenRate: null, openEligibleDelivered: 0 },
        ]),
      ).toEqual({ weakestStep: null, reason: 'not_enough_comparable_steps' });
    });

    it('picks the lowest unrounded open rate among editable steps and ignores removed steps', () => {
      expect(
        pickWeakestStep([
          { stepId: 'e_old', ordinal: null, subject: 'Old', editable: false, openRate: 5, rawOpenRate: 5, openEligibleDelivered: 20 },
          { stepId: 'e1', ordinal: 1, subject: 'One', editable: true, openRate: 66.7, rawOpenRate: 200 / 3, openEligibleDelivered: 3 },
          { stepId: 'e2', ordinal: 2, subject: 'Two', editable: true, openRate: 33.3, rawOpenRate: 100 / 3, openEligibleDelivered: 3 },
        ]),
      ).toEqual({
        weakestStep: { stepId: 'e2', ordinal: 2, subject: 'Two', openRate: 33.3 },
        reason: null,
      });
    });

    it('returns null when all comparable steps have identical rates', () => {
      expect(
        pickWeakestStep([
          { stepId: 'e1', ordinal: 1, subject: 'One', editable: true, openRate: 50, rawOpenRate: 50, openEligibleDelivered: 2 },
          { stepId: 'e2', ordinal: 2, subject: 'Two', editable: true, openRate: 50, rawOpenRate: 50, openEligibleDelivered: 4 },
        ]),
      ).toEqual({ weakestStep: null, reason: 'no_difference' });
    });
  });

  describe('reachableEmailStepIds', () => {
    it('returns only reachable EMAIL steps in BFS order', () => {
      const graph: WorkflowGraph = {
        schemaVersion: 1,
        trigger: { type: 'SIGNUP' },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'e1',
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: null, next: 'c1' },
          { id: 'c1', type: 'CHECK', rule: { type: 'PAID' }, yes: null, no: 'e2' },
          { id: 'e2', type: 'EMAIL', emailRevisionId: null, next: 'end' },
          { id: 'end', type: 'END' },
          { id: 'orphan', type: 'EMAIL', emailRevisionId: null, next: null },
        ],
      };
      expect(reachableEmailStepIds(graph)).toEqual(['e1', 'e2']);
    });
  });
});
