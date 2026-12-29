import { describe, expect, it } from 'vitest';
import { monthComparisonWindows, pickWeakestStep, rateOf, roundRate, sumTotals } from './automation-metrics.js';

const NONE = sumTotals([]);
/** Delivered emails with open tracking, `opened` of them opened. */
const tracked = (delivered: number, opened: number) => ({ ...NONE, accepted: delivered, delivered, openEligible: delivered, opened });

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
      expect(w.current.from.toISOString()).toBe('2026-06-01T00:00:00.000Z');
      expect(w.current.to.toISOString()).toBe('2026-06-15T12:00:00.001Z');
      expect(w.previous.from.toISOString()).toBe('2026-05-01T00:00:00.000Z');
      expect(w.previous.to.toISOString()).toBe('2026-05-15T12:00:00.001Z');
    });

    it('clamps the 31st against a shorter previous month to the full previous month without overlap', () => {
      const mar31 = monthComparisonWindows(new Date('2026-03-31T15:30:00.000Z'), 'UTC');
      expect(mar31.current.from.toISOString()).toBe('2026-03-01T00:00:00.000Z');
      expect(mar31.previous.from.toISOString()).toBe('2026-02-01T00:00:00.000Z');
      expect(mar31.previous.to.toISOString()).toBe('2026-03-01T00:00:00.000Z');

      const may31 = monthComparisonWindows(new Date('2026-05-31T08:00:00.000Z'), 'UTC');
      expect(may31.current.from.toISOString()).toBe('2026-05-01T00:00:00.000Z');
      expect(may31.previous.from.toISOString()).toBe('2026-04-01T00:00:00.000Z');
      expect(may31.previous.to.toISOString()).toBe('2026-05-01T00:00:00.000Z');
    });

    it('respects leap-year February 29 vs non-leap-year March 29', () => {
      const leap = monthComparisonWindows(new Date('2024-03-29T10:00:00.000Z'), 'UTC');
      expect(leap.previous.to.toISOString()).toBe('2024-02-29T10:00:00.001Z');

      const nonLeap = monthComparisonWindows(new Date('2026-03-29T10:00:00.000Z'), 'UTC');
      expect(nonLeap.previous.to.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    });

    it('wraps January to December of the previous year', () => {
      const jan = monthComparisonWindows(new Date('2026-01-10T09:00:00.000Z'), 'UTC');
      expect(jan.current.from.toISOString()).toBe('2026-01-01T00:00:00.000Z');
      expect(jan.previous.from.toISOString()).toBe('2025-12-01T00:00:00.000Z');
      expect(jan.previous.to.toISOString()).toBe('2025-12-10T09:00:00.001Z');
    });

    it('handles publication timezone month edges and DST spring-forward / fall-back', () => {
      // 2026-03-01T04:59:59.999Z is still Feb 28 23:59:59.999 EST in America/New_York
      const stillFeb = monthComparisonWindows(new Date('2026-03-01T04:59:59.999Z'), 'America/New_York');
      expect(stillFeb.timeZone).toBe('America/New_York');
      expect(stillFeb.current.from.toISOString()).toBe('2026-02-01T05:00:00.000Z');
      expect(stillFeb.previous.from.toISOString()).toBe('2026-01-01T05:00:00.000Z');

      // 2026-03-01T05:00:00.000Z is Mar 1 00:00:00.000 EST
      const mar1 = monthComparisonWindows(new Date('2026-03-01T05:00:00.000Z'), 'America/New_York');
      expect(mar1.current.from.toISOString()).toBe('2026-03-01T05:00:00.000Z');
      expect(mar1.previous.from.toISOString()).toBe('2026-02-01T05:00:00.000Z');
      expect(mar1.previous.to.toISOString()).toBe('2026-02-01T05:00:00.001Z');

      // DST spring-forward: Apr 8 02:30 EDT -> Mar 8 02:30 does not exist -> moves forward to Mar 8 03:00 EDT (07:00Z)
      const springGap = monthComparisonWindows(new Date('2026-04-08T06:30:00.000Z'), 'America/New_York');
      expect(springGap.current.from.toISOString()).toBe('2026-04-01T04:00:00.000Z');
      expect(springGap.previous.from.toISOString()).toBe('2026-03-01T05:00:00.000Z');
      expect(springGap.previous.to.toISOString()).toBe('2026-03-08T07:00:00.001Z');

      // DST fall-back: Dec 1 01:30 EST -> Nov 1 01:30 repeats -> picks first occurrence (01:30 EDT = 05:30Z)
      const fallRepeat = monthComparisonWindows(new Date('2026-12-01T06:30:00.000Z'), 'America/New_York');
      expect(fallRepeat.current.from.toISOString()).toBe('2026-12-01T05:00:00.000Z');
      expect(fallRepeat.previous.from.toISOString()).toBe('2026-11-01T04:00:00.000Z');
      expect(fallRepeat.previous.to.toISOString()).toBe('2026-11-01T05:30:00.001Z');
    });
  });

  describe('rateOf', () => {
    it('tells a measured zero from no deliveries, tracking off, interrupted and unknown', () => {
      const none = { eligible: 0, exact: null, rate: null };
      expect(rateOf(NONE, 'open')).toEqual({ ...none, count: 0, reason: 'no_deliveries' });
      expect(rateOf({ ...NONE, accepted: 4 }, 'open')).toEqual({ ...none, count: 0, reason: 'no_deliveries' });
      expect(rateOf({ ...NONE, delivered: 5, openUntracked: 5 }, 'open')).toEqual({ ...none, count: null, reason: 'tracking_off' });
      expect(rateOf({ ...NONE, delivered: 5, openUntracked: 2, openIncomplete: 3 }, 'open')).toEqual({
        ...none,
        count: null,
        reason: 'tracking_interrupted',
      });
      expect(rateOf({ ...NONE, delivered: 5 }, 'open')).toEqual({ ...none, count: null, reason: 'tracking_unknown' });
      expect(rateOf(tracked(5, 0), 'open')).toEqual({ count: 0, eligible: 5, exact: 0, rate: 0, reason: null });
    });

    it('divides by the deliveries of that metric only', () => {
      const totals = { ...NONE, accepted: 7, delivered: 6, openEligible: 3, opened: 2, openUntracked: 2, openIncomplete: 1, clickEligible: 4, clicked: 1, clickUntracked: 2 };
      expect(rateOf(totals, 'open')).toMatchObject({ count: 2, eligible: 3, rate: 66.7 });
      expect(rateOf(totals, 'click')).toMatchObject({ count: 1, eligible: 4, rate: 25 });
    });
  });

  describe('pickWeakestStep', () => {
    const step = (stepId: string, ordinal: number | null, totals = NONE, editable = ordinal !== null) => ({
      stepId,
      ordinal,
      subject: stepId.toUpperCase(),
      editable,
      totals,
    });

    it('needs two editable steps with tracked deliveries', () => {
      const none = { weakestStep: null, reason: 'not_enough_comparable_steps' };
      expect(pickWeakestStep([])).toEqual(none);
      expect(pickWeakestStep([step('e1', 1, tracked(2, 1)), step('removed', null, tracked(10, 1))])).toEqual(none);
      expect(pickWeakestStep([step('e1', 1, tracked(2, 1)), step('e2', 2)])).toEqual(none);
      expect(pickWeakestStep([step('e1', 1, tracked(2, 1)), step('e2', 2, { ...NONE, delivered: 3, openUntracked: 3 })])).toEqual(none);
    });

    it('compares before rounding and never points at a step that cannot be edited', () => {
      // 333/1000 = 33.3 and 1/3 = 33.33… both show as 33.3.
      expect(
        pickWeakestStep([step('e1', 1, tracked(3, 1)), step('e2', 2, tracked(1000, 333)), step('removed', null, tracked(20, 1))]),
      ).toEqual({ weakestStep: { stepId: 'e2', ordinal: 2, subject: 'E2', openRate: 33.3 }, reason: null });
    });

    it('names none when all are equal, and the first of two equally weak ones', () => {
      expect(pickWeakestStep([step('e1', 1, tracked(2, 1)), step('e2', 2, tracked(4, 2))])).toEqual({
        weakestStep: null,
        reason: 'no_difference',
      });
      expect(
        pickWeakestStep([step('e1', 1, tracked(4, 3)), step('e2', 2, tracked(2, 1)), step('e3', 3, tracked(4, 2))]).weakestStep?.stepId,
      ).toBe('e2');
    });
  });
});
