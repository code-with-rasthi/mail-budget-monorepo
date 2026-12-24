import { z } from 'zod';

const YEAR_MS = 366 * 24 * 60 * 60_000;

function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** When an email goes out: the exact moment, and the time zone the writer chose it in. */
export const scheduleFields = {
  scheduledAt: z.iso
    .datetime()
    .refine((v) => Date.parse(v) > Date.now(), 'Choose a time in the future.')
    .refine(
      (v) => Date.parse(v) < Date.now() + YEAR_MS,
      'Choose a time within a year.',
    ),
  timeZone: z.string().max(100).refine(isTimeZone, 'Choose a valid time zone.'),
};

export const scheduleSchema = z.strictObject(scheduleFields);
export type ScheduleInput = z.infer<typeof scheduleSchema>;

export const MAX_TEST_RECIPIENTS = 5;

export const testRecipientsSchema = z.strictObject({
  to: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .max(254)
        .pipe(z.email('Enter a valid email address for each recipient.')),
    )
    .min(1, 'Enter an email address.')
    .max(
      MAX_TEST_RECIPIENTS,
      `Send a test to at most ${MAX_TEST_RECIPIENTS} addresses at a time.`,
    )
    .refine(
      (list) => new Set(list).size === list.length,
      'Enter each email address once.',
    ),
});
