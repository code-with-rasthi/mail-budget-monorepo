import type { Prisma } from '../generated/prisma/client.js';
import { blockedEmailsQuery } from '../subscribers/do-not-send.js';
import type { Sender } from './sender-domains.service.js';
import { escapeHtml, personalize } from './subscriber-mailer.js';

/** Test emails to other people, so they can't be used to email strangers. */
const TESTS_PER_HOUR = 30;
const TESTS_PER_ADDRESS_PER_DAY = 20;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export type TestRefusal = { status: 409 | 429; code: 'address_blocked' | 'too_many_tests'; message: string };

/**
 * Why these test emails to other people can't all go out, each at its time, or null. Lock the
 * publication first, and save each email in `test_emails` when it goes out.
 */
export async function refuseTests(
  tx: Prisma.TransactionClient,
  publicationId: string,
  planned: { email: string; at: Date }[],
  now: Date,
): Promise<TestRefusal | null> {
  if (!planned.length) return null;
  const emails = [...new Set(planned.map((test) => test.email))];
  const blocked = await tx.subscriber.findFirst({
    where: { publicationId, email: { in: emails }, status: { in: ['BOUNCED', 'COMPLAINED', 'SUPPRESSED'] } },
    select: { email: true },
  });
  const blockedEmail = blocked?.email ?? (await tx.$queryRaw<{ email: string }[]>(blockedEmailsQuery(publicationId, emails)))[0]?.email;
  if (blockedEmail)
    return {
      status: 409,
      code: 'address_blocked',
      message: `${blockedEmail} can’t be emailed: it bounced, reported spam or is on your do-not-send list.`,
    };

  const yesterday = new Date(now.getTime() - DAY_MS);
  await tx.testEmail.deleteMany({ where: { createdAt: { lt: yesterday } } });
  const sent = await tx.testEmail.findMany({
    where: { createdAt: { gt: yesterday }, OR: [{ publicationId }, { email: { in: emails } }] },
    select: { publicationId: true, email: true, createdAt: true },
  });
  const all = [
    // Another server's clock may be a little ahead.
    ...sent.map((test) => ({ email: test.email, at: test.createdAt < now ? test.createdAt : now, ours: test.publicationId === publicationId })),
    ...planned.map((test) => ({ ...test, ours: true })),
  ];
  const tooMany = planned.some(({ email, at }) => {
    const since = (ms: number) => all.filter((test) => test.at <= at && test.at.getTime() > at.getTime() - ms);
    return (
      since(HOUR_MS).filter((test) => test.ours).length > TESTS_PER_HOUR ||
      since(DAY_MS).filter((test) => test.email === email).length > TESTS_PER_ADDRESS_PER_DAY
    );
  });
  return tooMany
    ? {
        status: 429,
        code: 'too_many_tests',
        message: 'You’ve sent a lot of test emails to other people. Try again later, or send the test to yourself.',
      }
    : null;
}

/** A rendered email as a test: marked in the subject, and with an unsubscribe link that does nothing. */
export function testMessage(
  email: { subject: string; html: string },
  sender: Sender,
  to: { email: string; name: string | null },
  webOrigin: string,
) {
  const firstName = to.name?.trim().split(/\s+/)[0] ?? null;
  return {
    from: { name: sender.name, address: sender.address },
    ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
    to: to.email,
    subject: `[Test] ${personalize(email.subject, firstName, false)}`,
    html: personalize(email.html, firstName, true).replaceAll(
      '{{unsubscribe_url}}',
      escapeHtml(new URL('/unsubscribe?test=1', webOrigin).href),
    ),
  };
}
