import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import {
  historyQuery, overviewQuery, type HistoryItem, type OverviewRow,
} from '../src/payments/payment-reports.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `reports-${randomUUID().slice(0, 12)}`;
const now = new Date('2026-04-15T12:00:00Z');
const april = new Date('2026-04-01T04:00:00Z');
const march = new Date('2026-03-01T05:00:00Z');
const may = new Date('2026-05-01T04:00:00Z');
const earlier = new Date('2026-03-15T12:00:00Z');
const later = new Date('2026-04-20T12:00:00Z');

describe('Paid Plans reports (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cookie: string;
  let userId: string;
  let publicationId: string;
  let count = 0;

  async function publication() {
    const slug = `${runId}-${count++}`;
    const site = await prisma.publication.create({
      data: {
        name: slug, slug, timezone: 'America/New_York',
        members: { create: { userId, role: 'OWNER' } },
      },
    });
    return site.id;
  }
  const get = (path: string) => request(app.getHttpServer())
    .get(`/v1/publications/${publicationId}/payments/${path}`).set('Cookie', cookie);
  const overview = async () =>
    (await get('overview').expect('Cache-Control', 'private, no-store').expect(200)).body;

  async function reader(status: 'ACTIVE' | 'UNSUBSCRIBED' = 'ACTIVE') {
    return prisma.subscriber.create({
      data: { publicationId, name: 'Test Reader', email: `reader-${count++}@example.test`, status },
    });
  }
  function subscription(data: Partial<Prisma.ReaderSubscriptionUncheckedCreateInput> = {}) {
    return prisma.readerSubscription.create({
      data: {
        publicationId, stripeSubscriptionId: `sub_${randomUUID()}`, stripeAccountId: 'acct_test',
        stripeCustomerId: 'cus_test', planName: 'Test Plus', priceCents: 500, currency: 'USD',
        billingPeriod: 'MONTHLY', status: 'ACTIVE', checkedAt: now, nextCheckAt: null, ...data,
      },
    });
  }
  function payment(
    sub: { id: string; publicationId: string },
    data: Partial<Prisma.ReaderPaymentUncheckedCreateInput> = {},
  ) {
    return prisma.readerPayment.create({
      data: {
        publicationId: sub.publicationId, subscriptionId: sub.id, stripeInvoiceId: `in_${randomUUID()}`,
        status: 'PAID', amountCents: 500, currency: 'USD', billingPeriod: 'MONTHLY',
        periodStart: earlier, periodEnd: later, invoicedAt: earlier, attemptCount: 1,
        paidAt: !data.status || data.status === 'PAID' ? april : null, checkedAt: now, ...data,
      },
    });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = setupApp(module.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    vi.useFakeTimers({ toFake: ['Date'], now });
    const signup = await request(app.getHttpServer()).post('/v1/auth/signup').send({
      email: `owner@${runId}.test`, password: 'a-long-enough-password', name: 'Test Owner',
    }).expect(201);
    userId = signup.body.id;
    cookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!.split(';')[0];
  });
  beforeEach(async () => {
    publicationId = await publication();
  });
  afterAll(async () => {
    vi.useRealTimers();
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: `${runId}-` } } });
    await prisma.user.deleteMany({ where: { email: `owner@${runId}.test` } });
    await app.close();
  });

  it('gives twelve empty months and no rate without a paying reader', async () => {
    const months = [
      '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10',
      '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04',
    ].map((month) => ({ month, paidReaders: 0 }));
    const empty = {
      paidReaders: { now: 0, changeThisMonth: 0 }, totalReaders: 0,
      monthlyEarnings: { cents: 0, changeCents: 0, currency: 'USD' },
      stoppedThisMonth: { readers: 0, percent: null }, months,
      failedCards: { readers: 0, nextAttemptAt: null },
    };
    expect(await overview()).toEqual(empty);
    await get('history').expect(200, { items: [], next: null });

    const trial = await subscription({ subscriberId: (await reader()).id, status: 'TRIALING' });
    await payment(trial, { amountCents: 0 });
    expect(await overview()).toEqual({ ...empty, totalReaders: 1 });
  });

  it('counts readers once, bills each subscription once and rounds only the combined yearly prices', async () => {
    const subscriberId = (await reader()).id;
    await reader('UNSUBSCRIBED');
    const monthly = await subscription({ subscriberId, cancelAtPeriodEnd: true, cancelsAt: later });
    await payment(monthly, { refundedCents: 200 });
    await payment(monthly, { periodStart: april, periodEnd: may });
    for (const id of [subscriberId, null]) {
      const yearly = await subscription({ subscriberId: id, billingPeriod: 'YEARLY', priceCents: 12005 });
      await payment(yearly, { periodStart: now, billingPeriod: 'YEARLY', amountCents: 12005 });
    }
    await payment(await subscription(), { refundedCents: 500 });
    await payment(await subscription(), { periodEnd: null });
    await payment(await subscription(), { periodStart: null });
    await payment(await subscription(), { periodStart: later, periodEnd: may });
    const result = await overview();
    expect(result).toMatchObject({
      paidReaders: { now: 2, changeThisMonth: 1 }, totalReaders: 1,
      monthlyEarnings: { cents: 2501, changeCents: 2001, currency: 'USD' },
      stoppedThisMonth: { readers: 0, percent: 0 },
    });
    expect(result.months.at(-1)).toEqual({ month: '2026-04', paidReaders: result.paidReaders.now });
  });

  it('uses local month ends on both sides of DST and excludes a stop exactly at midnight', async () => {
    await payment(await subscription({ status: 'CANCELED', endedAt: march }), {
      periodStart: new Date('2026-03-01T04:59:59.999Z'), periodEnd: march,
    });
    await payment(await subscription({ status: 'CANCELED', endedAt: april }), {
      periodStart: march, periodEnd: april,
    });
    await payment(await subscription(), { periodStart: april, periodEnd: may });
    await payment(await subscription({ status: 'UNPAID' }), {
      periodStart: new Date('2026-04-01T03:59:59.999Z'), periodEnd: april,
    });
    const result = await overview();
    expect(result.months.slice(-3)).toEqual([
      { month: '2026-02', paidReaders: 1 }, { month: '2026-03', paidReaders: 2 },
      { month: '2026-04', paidReaders: 1 },
    ]);
    expect(result.paidReaders).toEqual({ now: 1, changeThisMonth: 0 });
    expect(result.stoppedThisMonth).toEqual({ readers: 0, percent: 0 });
  });

  it('keeps report boundaries and returned dates independent of the database session zone', async () => {
    const sub = await subscription({ status: 'PAST_DUE' });
    await payment(sub, { periodStart: april, periodEnd: may });
    await payment(await subscription(), { periodStart: now, periodEnd: may, invoicedAt: march, paidAt: now });
    const nextAttemptAt = new Date(now.getTime() + 1);
    await payment(sub, { status: 'OPEN', nextAttemptAt, invoicedAt: now });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Kathmandu'`;
      const months = await tx.$queryRaw<OverviewRow[]>(overviewQuery(publicationId, now, 'America/New_York'));
      expect(months.at(-2)).toMatchObject({ month: '2026-03', paidReaders: 0 });
      expect(months.at(-1)).toMatchObject({ month: '2026-04', atStart: 1, paidReaders: 2, nextAttemptAt });
      const items = await tx.$queryRaw<HistoryItem[]>(historyQuery(publicationId, { limit: 5 }));
      expect(items.map((item) => item.date)).toEqual([now, april, now]);
    });
  });

  it.each([
    ['+05:30', '2026-03-31T18:30:00Z'],
    ['AET', '2026-03-31T13:00:00Z'],
    ['CST', '2026-04-01T05:00:00Z'],
  ])('uses the publication’s %s month boundary', async (timezone, start) => {
    await prisma.publication.update({ where: { id: publicationId }, data: { timezone } });
    await payment(await subscription(), { periodStart: new Date(start) });
    const result = await overview();
    expect(result.months.at(-2).paidReaders).toBe(0);
    expect(result.paidReaders).toEqual({ now: 1, changeThisMonth: 0 });
  });

  it('includes readers who both started and stopped this month', async () => {
    const endedAt = new Date('2026-04-10T00:00:00Z');
    await payment(await subscription({ status: 'CANCELED', endedAt }), {
      periodStart: new Date('2026-04-02T00:00:00Z'), periodEnd: endedAt,
    });
    const result = await overview();
    expect(result.paidReaders).toEqual({ now: 0, changeThisMonth: 0 });
    expect(result.stoppedThisMonth).toEqual({ readers: 1, percent: 100 });
  });

  it('caps earlier periods at cancellation and counts a restart as one continuing reader', async () => {
    const canceled = await subscription({ status: 'CANCELED', endedAt: now });
    await payment(canceled, { periodStart: march, periodEnd: may });
    await payment(canceled, { periodStart: april, periodEnd: may });
    const subscriberId = (await reader()).id;
    const endedAt = new Date('2026-04-05T00:00:00Z');
    await payment(await subscription({ subscriberId, status: 'CANCELED', endedAt }));
    await payment(await subscription({ subscriberId }), { periodStart: now, periodEnd: may });
    await payment(await subscription({ status: 'PAUSED' }), { periodStart: april, periodEnd: endedAt });
    const result = await overview();
    expect(result.paidReaders).toEqual({ now: 1, changeThisMonth: -2 });
    expect(result.monthlyEarnings).toEqual({ cents: 500, changeCents: -1000, currency: 'USD' });
    expect(result.stoppedThisMonth).toEqual({ readers: 2, percent: 66.7 });
  });

  it('keeps a late renewal and retry days until the subscription ends', async () => {
    await payment(await subscription(), { periodEnd: new Date(now.getTime() - 3_600_000) });
    const due = await subscription({ status: 'PAST_DUE' });
    await payment(due, { periodStart: march, periodEnd: april });
    for (const nextAttemptAt of [now, earlier, null, may, later])
      await payment(due, { status: 'OPEN', nextAttemptAt });
    await payment(await subscription({ status: 'PAST_DUE' }), { status: 'OPEN', attemptCount: 0 });
    const result = await overview();
    expect(result.paidReaders).toEqual({ now: 2, changeThisMonth: 0 });
    expect(result.failedCards).toEqual({ readers: 1, nextAttemptAt: later.toISOString() });
    await prisma.readerSubscription.update({
      where: { publicationId, id: due.id }, data: { status: 'CANCELED', endedAt: now },
    });
    expect(await overview()).toMatchObject({
      paidReaders: { now: 1, changeThisMonth: -1 },
      stoppedThisMonth: { readers: 1, percent: 50 },
      failedCards: { readers: 0, nextAttemptAt: null },
    });
  });

  it('does not extend an earlier payment across a gap between paid periods', async () => {
    const sub = await subscription();
    await payment(sub, { periodStart: march, periodEnd: earlier });
    await payment(sub, { periodStart: now, periodEnd: may });
    const result = await overview();
    expect(result.paidReaders).toEqual({ now: 1, changeThisMonth: 1 });
    expect(result.months.at(-2).paidReaders).toBe(0);
  });

  it('keeps another publication out of every report and ignores its cursor', async () => {
    const other = await publication();
    const otherReader = await prisma.subscriber.create({
      data: { publicationId: other, email: 'other@example.test' },
    });
    const otherSub = await subscription({ publicationId: other, subscriberId: otherReader.id, status: 'PAST_DUE' });
    const foreign = await payment(otherSub, { invoicedAt: now });
    await payment(otherSub, { status: 'OPEN', nextAttemptAt: later });
    const result = await overview();
    expect(result.totalReaders).toBe(0);
    expect(result.months.every((m: { paidReaders: number }) => m.paidReaders === 0)).toBe(true);
    expect(result.failedCards).toEqual({ readers: 0, nextAttemptAt: null });
    const mine = await payment(await subscription());
    const { body } = await get('history').expect(200);
    expect(body.items).toEqual([expect.objectContaining({ id: mine.id, reader: null })]);
    await get(`history?after=${foreign.id}`).expect(200, { items: [], next: null });
    await get(`history?after=${randomUUID()}`).expect(200, { items: [], next: null });
  });

  it('shows and filters the same statuses, with original terms and payment dates', async () => {
    const { id, name, email } = await reader();
    const sub = await subscription({ subscriberId: id });
    const due = await subscription({ status: 'PAST_DUE' });
    const paid = await payment(sub, { billingPeriod: 'YEARLY' });
    const groups = {
      PAID: [paid],
      PARTLY_REFUNDED: [await payment(sub, { refundedCents: 50 })],
      REFUNDED: [await payment(sub, { refundedCents: 500 })],
      TRYING_AGAIN: [
        await payment(due, { status: 'OPEN' }),
        await payment(sub, { status: 'OPEN', nextAttemptAt: later }),
      ],
      FAILED: [
        await payment(sub, { status: 'OPEN' }),
        await payment(sub, { status: 'UNCOLLECTIBLE', attemptCount: 0 }),
      ],
    };
    await payment(sub, { status: 'VOID' });
    await payment(sub, { amountCents: 0 });
    await payment(due, { status: 'OPEN', attemptCount: 0, nextAttemptAt: later });
    const { body } = await get('history?limit=100').expect('Cache-Control', 'private, no-store').expect(200);
    expect(body.items).toHaveLength(7);
    expect(body.items).toContainEqual({
      id: paid.id, reader: { id, name, email }, planName: 'Test Plus', billingPeriod: 'YEARLY',
      amountCents: 500, refundedCents: 0, currency: 'USD', date: april.toISOString(), status: 'PAID',
    });
    expect(body.items).toContainEqual(expect.objectContaining({
      id: groups.TRYING_AGAIN[0].id, reader: null, date: earlier.toISOString(),
    }));
    for (const [status, rows] of Object.entries(groups)) {
      const filtered = await get(`history?status=${status}`).expect(200);
      const items = body.items.filter((item: HistoryItem) => item.status === status);
      expect(filtered.body).toEqual({ items, next: null });
      expect(items.map((item: HistoryItem) => item.id)).toEqual(rows.map((row) => row.id).sort().reverse());
    }
    expect((await overview()).failedCards).toEqual({ readers: 1, nextAttemptAt: null });
  });

  it('pages by invoice time then id even when a newer invoice arrives', async () => {
    const sub = await subscription();
    const tied = await Promise.all(Array.from({ length: 6 }, () => payment(sub)));
    const ids = tied.map((row) => row.id).sort().reverse();
    const last = await payment(sub, { invoicedAt: march, paidAt: now });
    const { body } = await get('history').expect(200);
    expect(body.items.map((item: HistoryItem) => item.id)).toEqual(ids.slice(0, 5));
    expect(body.next).toBe(ids[4]);
    await payment(sub, { invoicedAt: now });
    const next = await get(`history?limit=2&after=${ids[4].toUpperCase()}`).expect(200);
    expect(next.body.items.map((item: HistoryItem) => item.id)).toEqual([ids[5], last.id]);
    expect(next.body.next).toBeNull();
  });

  it('rejects invalid history filters and cursors', async () => {
    for (const query of ['after=bad', 'status=OPEN', 'extra=1', 'limit=0', 'limit=1.5', 'limit=101'])
      await get(`history?${query}`).expect(400);
  });
});
