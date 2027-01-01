import {
  addCalendarDaysToDate,
  anniversarySignupRange,
  endOfLocalDate,
  localDateString,
  resolveScanTimezone,
  startOfLocalDate,
} from './automation-scan-dates.js';

describe('automation scan date helpers', () => {
  it('resolves publication timezone and falls back to UTC on missing or invalid values', () => {
    expect(resolveScanTimezone('America/New_York')).toBe('America/New_York');
    expect(resolveScanTimezone('Pacific/Kiritimati')).toBe('Pacific/Kiritimati');
    expect(resolveScanTimezone(null)).toBe('UTC');
    expect(resolveScanTimezone('Invalid/Zone')).toBe('UTC');
  });

  it('computes local calendar dates and exact day boundaries across timezones and DST', () => {
    // 2026-03-01T02:00:00Z is still 2026-02-28 in America/Los_Angeles (UTC-8)
    expect(localDateString(new Date('2026-03-01T02:00:00Z'), 'America/Los_Angeles')).toBe('2026-02-28');
    // 2026-02-28T11:00:00Z is already 2026-03-01 in Pacific/Kiritimati (UTC+14)
    expect(localDateString(new Date('2026-02-28T11:00:00Z'), 'Pacific/Kiritimati')).toBe('2026-03-01');

    // Spring-forward day in America/New_York (2026-03-08) is 23 hours long
    const springStart = startOfLocalDate('2026-03-08', 'America/New_York');
    const springNext = startOfLocalDate('2026-03-09', 'America/New_York');
    expect(springStart.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(springNext.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    expect((springNext.getTime() - springStart.getTime()) / 3_600_000).toBe(23);
    expect(endOfLocalDate('2026-03-08', 'America/New_York').toISOString()).toBe('2026-03-09T03:59:59.999Z');

    // Fall-back day in America/New_York (2026-11-01) is 25 hours long
    const fallStart = startOfLocalDate('2026-11-01', 'America/New_York');
    const fallNext = startOfLocalDate('2026-11-02', 'America/New_York');
    expect((fallNext.getTime() - fallStart.getTime()) / 3_600_000).toBe(25);

    // Midnight DST spring-forward gap in America/Havana (2026-03-08 00:00 -> 01:00 CDT = 05:00Z)
    expect(startOfLocalDate('2026-03-08', 'America/Havana').toISOString()).toBe('2026-03-08T05:00:00.000Z');

    expect(addCalendarDaysToDate('2024-02-28', 1)).toBe('2024-02-29');
    expect(addCalendarDaysToDate('2024-02-29', 1)).toBe('2024-03-01');
    expect(addCalendarDaysToDate('2025-02-28', 1)).toBe('2025-03-01');
  });

  it('computes exact first signup anniversary windows including Feb 29 -> Feb 28 clamping', () => {
    // 2025-02-28 follows leap year 2024: includes BOTH 2024-02-28 and 2024-02-29 signups.
    const clamped = anniversarySignupRange('2025-02-28', 'America/New_York');
    expect(clamped).toEqual({
      from: new Date('2024-02-28T05:00:00.000Z'),
      to: new Date('2024-03-01T05:00:00.000Z'),
    });

    // 2026-02-28 follows non-leap year 2025: includes ONLY 2025-02-28 signups.
    const regular = anniversarySignupRange('2026-02-28', 'America/New_York');
    expect(regular).toEqual({
      from: new Date('2025-02-28T05:00:00.000Z'),
      to: new Date('2025-03-01T05:00:00.000Z'),
    });

    // First anniversary NEVER falls on Feb 29 (previous year is never a leap year).
    expect(anniversarySignupRange('2028-02-29', 'UTC')).toBeNull();
    expect(anniversarySignupRange('2024-02-29', 'America/New_York')).toBeNull();

    // Regular day in UTC+14
    expect(anniversarySignupRange('2026-03-01', 'Pacific/Kiritimati')).toEqual({
      from: new Date('2025-02-28T10:00:00.000Z'),
      to: new Date('2025-03-01T10:00:00.000Z'),
    });
  });
});
