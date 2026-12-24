import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import {
  EmailEventsService,
  type SesEvent,
} from '../src/email/email-events.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SegmentRulesService } from '../src/segments/segment-rules.service.js';
import type { Condition } from '../src/segments/segments.schemas.js';
import { matchingSubscribersQuery } from '../src/segments/segment-query.js';

describe('Newsletter ingestion through segment preview', () => {
  let app: TestingModule;
  let db: PrismaService;
  let events: EmailEventsService;
  let segments: SegmentRulesService;
  let publicationId: string;
  let subscriberId: string;
  const now = new Date(Date.now() - 1000);
  const ago = (days: number) => new Date(now.getTime() - days * 86400000);
  const preview = (...conditions: Condition[]) =>
    segments.preview(
      publicationId,
      { match: 'all', conditions, groups: [] },
      { limit: 5 },
    );

  beforeAll(async () => {
    app = await Test.createTestingModule({ imports: [AppModule] }).compile();
    db = app.get(PrismaService);
    events = app.get(EmailEventsService);
    segments = app.get(SegmentRulesService);
  });
  beforeEach(async () => {
    publicationId = randomUUID();
    subscriberId = randomUUID();
    await db.publication.create({
      data: {
        id: publicationId,
        slug: publicationId,
        name: 'Signals',
        subscribers: {
          create: { id: subscriberId, email: 'reader@example.test' },
        },
        emailSettings: { create: { fromName: 'News' } },
      },
    });
  });
  afterEach(async () => {
    await db.publication.deleteMany({ where: { id: publicationId } });
  });
  afterAll(async () => {
    await app.close();
  });

  async function newsletter(tracked: boolean | null = true, days = 45) {
    const messageId = randomUUID();
    const post = await db.post.create({
      data: { publicationId, slug: messageId, title: 'Issue', body: {} },
    });
    const send = await db.emailSend.create({
      data: {
        publicationId,
        postId: post.id,
        subject: 'Issue',
        audience: 'EVERYONE',
        status: 'SENT',
        trackOpens: tracked,
        trackClicks: tracked,
        deliveries: { create: { subscriberId, messageId, sentAt: ago(days) } },
      },
    });
    const record = (event: SesEvent, received = now) =>
      events.record({ ...event, mail: { messageId } }, received);
    return { id: send.id, postId: post.id, record };
  }
  it('keeps first and latest provider opens through delayed delivery, reordering and replay', async () => {
    const send = await newsletter();
    const open = (days: number) =>
      send.record({
        eventType: 'Open',
        open: { timestamp: ago(days).toISOString() },
      });
    await open(41);
    expect(
      (
        await preview({
          field: 'lastOpened',
          operator: 'withinDays',
          value: 30,
        })
      ).matches,
    ).toBe(0);
    await open(1);
    await open(42);
    await open(1);
    expect(
      await db.emailEvent.findMany({ where: { sendId: send.id } }),
    ).toEqual([
      expect.objectContaining({
        occurredAt: ago(42),
        receivedAt: now,
        lastOpenedAt: ago(1),
      }),
    ]);
    expect(
      (await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }))
        .openCount,
    ).toBe(1);
    expect(
      (
        await preview(
          { field: 'opens', operator: 'eq', value: 1 },
          { field: 'lastOpened', operator: 'withinDays', value: 30 },
        )
      ).matches,
    ).toBe(1);
    expect(
      (
        await preview({
          field: 'lastOpened',
          operator: 'outsideDays',
          value: 30,
        })
      ).matches,
    ).toBe(0);
  });
  it('preserves confirmed historical engagement without inventing rate denominators', async () => {
    const old = await newsletter(null);
    await old.record({
      eventType: 'Open',
      open: { timestamp: ago(2).toISOString() },
    });
    await old.record({
      eventType: 'Click',
      click: { link: 'https://example.test/story' },
    });
    const observed = async () => {
      const result = await preview(
        { field: 'opens', operator: 'eq', value: 1 },
        { field: 'clicks', operator: 'eq', value: 1 },
        { field: 'postOpened', operator: 'is', value: old.postId },
        { field: 'postClicked', operator: 'is', value: old.postId },
        { field: 'lastOpened', operator: 'withinDays', value: 7 },
      );
      expect(result.sample[0]?.clicks).toBe(1);
      expect(
        (await preview({ field: 'opens', operator: 'eq', value: 0 })).matches,
      ).toBe(0);
      for (const field of [
        'openRate',
        'clickRate',
        'clickToOpenRate',
      ] as const) {
        expect(await preview({ field, operator: 'missing' })).toMatchObject({
          matches: 1,
          measured: 0,
        });
      }
    };
    await observed();
    const fresh = await newsletter(true, 1);
    await fresh.record({ eventType: 'Delivery' });
    await observed();
    expect(
      (
        await preview({
          field: 'openRate',
          operator: 'eq',
          value: 0,
          windowDays: 7,
        })
      ).matches,
    ).toBe(1);
  });

  it('excludes incomplete channel histories independently, even after re-enabling tracking', async () => {
    const send = await newsletter();
    await send.record({
      eventType: 'Delivery',
      delivery: { timestamp: ago(40).toISOString() },
    });
    const settings = (trackOpens: boolean) =>
      db.emailSettings.update({
        where: { publicationId },
        data: { trackOpens },
      });
    await settings(false);
    await send.record({ eventType: 'Open' });
    await settings(true);
    expect(
      await db.emailEvent.count({ where: { sendId: send.id, type: 'OPENED' } }),
    ).toBe(0);
    expect(
      await preview({ field: 'opens', operator: 'eq', value: 0 }),
    ).toMatchObject({ matches: 0, measured: 0 });
    expect(
      await preview({ field: 'clicks', operator: 'eq', value: 0 }),
    ).toMatchObject({ matches: 1, measured: 1 });
    const fresh = await newsletter(true, 2);
    await fresh.record({ eventType: 'Delivery' });
    expect(
      (await preview({ field: 'opens', operator: 'eq', value: 0 })).matches,
    ).toBe(0);
    expect(
      (
        await preview({
          field: 'opens',
          operator: 'eq',
          value: 0,
          windowDays: 7,
        })
      ).matches,
    ).toBe(1);
  });

  it('ignores unusable and operational clicks and falls back to receipt time for invalid timestamps', async () => {
    const send = await newsletter();
    for (const link of [
      undefined,
      '',
      '  ',
      'not a URL',
      'https://example.test/unsubscribe?token=x',
      'https://example.test/v1/public/unsubscribe/one-click',
    ]) {
      await send.record({ eventType: 'Click', click: { link } });
    }
    expect(await db.emailEvent.count({ where: { sendId: send.id } })).toBe(0);
    expect(
      (await preview({ field: 'delivered', operator: 'gt', value: 0 })).matches,
    ).toBe(0);
    await send.record({
      eventType: 'Click',
      click: { link: 'https://example.test/article', timestamp: 'invalid' },
    });
    expect(
      await db.emailEvent.findFirst({ where: { sendId: send.id } }),
    ).toMatchObject({ occurredAt: now });
    expect(
      await preview({ field: 'clickToOpenRate', operator: 'present' }),
    ).toMatchObject({ measured: 0, matches: 0 });
  });

  it('counts only the five most recent measurable newsletters, skipping disabled sends', async () => {
    const rule = { field: 'opensLastFive', operator: 'eq', value: 4 } as const;
    for (const days of [8, 7, 6, 5]) {
      const send = await newsletter(true, days);
      await send.record({ eventType: 'Open' });
    }
    const untracked = await newsletter(false, 4);
    await untracked.record({ eventType: 'Delivery' });
    expect(await preview(rule)).toMatchObject({ measured: 0, matches: 0 });
    for (const [days, matches] of [
      [3, 1],
      [2, 0],
    ] as const) {
      const next = await newsletter(true, days);
      await next.record({ eventType: 'Delivery' });
      expect(await preview(rule)).toMatchObject({ measured: 1, matches });
    }
  });

  it('preserves unknown under negation and requires coverage in each requested window', async () => {
    const old = await newsletter(true, 40);
    await old.record({ eventType: 'Delivery' });
    const recent = await newsletter(true, 2);
    await db.emailSend.update({
      where: { id: recent.id },
      data: { trackClicks: false },
    });
    await recent.record({ eventType: 'Open' });
    const clicks = {
      field: 'clicks',
      operator: 'gt',
      value: 0,
      windowDays: 7,
    } as const;
    const result = await segments.preview(
      publicationId,
      {
        match: 'none',
        conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
        groups: [
          {
            match: 'all',
            conditions: [
              clicks,
              { field: 'opens', operator: 'gt', value: 0, windowDays: 60 },
            ],
          },
        ],
      },
      { limit: 5 },
    );
    expect(result).toMatchObject({ measured: 0, matches: 0 });
    expect(await preview({ ...clicks, windowDays: 60 })).toMatchObject({
      measured: 1,
      matches: 0,
    });
  });

  it('applies a lower-exclusive and upper-inclusive send window to the shared evaluator', async () => {
    const send = await newsletter(true, 7);
    await send.record({
      eventType: 'Delivery',
      delivery: { timestamp: ago(7).toISOString() },
    });
    const evaluate = async (asOf: Date) =>
      db.$queryRaw(
        matchingSubscribersQuery(
          publicationId,
          {
            match: 'all',
            conditions: [
              { field: 'delivered', operator: 'gte', value: 1, windowDays: 7 },
            ],
            groups: [],
          },
          asOf,
        ),
      );
    expect(await evaluate(ago(7))).toEqual([{ id: subscriberId }]);
    expect(await evaluate(now)).toEqual([]);
  });
});
