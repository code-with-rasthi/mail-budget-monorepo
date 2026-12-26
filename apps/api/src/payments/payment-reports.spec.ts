import { reportMonths } from './payment-reports.js';

describe('reportMonths', () => {
  it.each([
    ['America/Havana', '2026-11', '2026-11-01T04:00:00Z'], // midnight repeats
    ['America/Asuncion', '2023-10', '2023-10-01T04:00:00Z'], // midnight is skipped
    ['America/New_York', '2026-03', '2026-03-01T05:00:00Z'],
    ['America/New_York', '2026-04', '2026-04-01T04:00:00Z'],
    ['AET', '2026-01', '2025-12-31T13:00:00Z'],
    ['CST', '2026-06', '2026-06-01T05:00:00Z'],
    ['+05:30', '2026-01', '2025-12-31T18:30:00Z'],
    ['+0530', '2026-01', '2025-12-31T18:30:00Z'],
  ])('starts %s %s at its first instant', (zone, month, instant) => {
    const start = new Date(instant);
    const now = new Date(start.getTime() + 30 * 60_000);
    const months = reportMonths(now, zone);
    expect(months).toHaveLength(12);
    expect(months.at(-1)).toEqual({ month, start, asOf: now });
    expect(months.at(-2)!.asOf).toEqual(new Date(start.getTime() - 1));
  });

  it('orders months across the local new year', () => {
    const months = reportMonths(new Date('2025-12-31T23:00:00Z'), 'AET');
    expect(months[0].month).toBe('2025-02');
    expect(months.slice(-2).map(({ month }) => month)).toEqual(['2025-12', '2026-01']);
  });
});
