import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const rules = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [],
};

describe('Subscriber segmentation schema', () => {
  const publicationId = randomUUID();
  const otherId = randomUUID();
  const subscriberId = randomUUID();
  const segmentId = randomUUID();
  const tagId = randomUUID();
  const member = { publicationId, segmentId, subscriberId };
  const assignment = { publicationId, subscriberId, tagId };
  let db: PrismaClient;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    await db.publication.createMany({
      data: [publicationId, otherId].map((id) => ({
        id,
        name: 'Test',
        slug: id,
      })),
    });
    await db.subscriber.create({
      data: { id: subscriberId, publicationId, email: 'reader@example.test' },
    });
    await db.segment.create({
      data: {
        id: segmentId,
        publicationId,
        name: 'Paid',
        type: 'DYNAMIC',
        rules,
      },
    });
    await db.tag.create({ data: { id: tagId, publicationId, name: 'VIP' } });
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.publication.deleteMany({
        where: { id: { in: [publicationId, otherId] } },
      });
    } finally {
      await db.$disconnect();
    }
  });

  it('scopes normalized names and ready-made keys to each publication', async () => {
    const data = { publicationId, name: ' paid ', type: 'MANUAL' as const };
    await expect(db.segment.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    });
    await expect(
      db.tag.create({ data: { publicationId, name: 'vip' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await db.segment.create({ data: { ...data, publicationId: otherId } });
    await db.tag.create({ data: { publicationId: otherId, name: 'VIP' } });

    const preset = {
      publicationId,
      name: 'Paid',
      type: 'DYNAMIC' as const,
      rules,
      systemKey: 'paid',
    };
    await db.segment.create({ data: preset });
    await expect(
      db.segment.create({ data: { ...preset, name: 'Renamed' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await db.segment.create({ data: { ...preset, publicationId: otherId } });
  });

  it('stores optional reader attributes and rejects malformed country codes', async () => {
    const data = {
      publicationId,
      email: 'location@example.test',
      acquisitionChannel: 'newsletter referral',
      countryCode: 'CA',
      region: 'Ontario',
      city: 'Toronto',
    };
    const reader = await db.subscriber.create({ data });
    expect(reader).toMatchObject(data);
    await expect(
      db.subscriber.update({
        where: { id: reader.id },
        data: { countryCode: '1A' },
      }),
    ).rejects.toThrow(/subscribers_country_code_check/);
  });

  it('rejects invalid rule containers and scheduling on fixed lists', async () => {
    const data = { publicationId, name: 'Invalid' };
    for (const fields of [
      { type: 'MANUAL', rules },
      { type: 'DYNAMIC' },
      { type: 'STATIC', rules: { match: 'all' } },
      { type: 'DYNAMIC', rules: { ...rules, conditions: [] } },
      { type: 'STATIC', rules, recalculateAfter: new Date() },
    ] as const) {
      await expect(
        db.segment.create({ data: { ...data, ...fields } }),
      ).rejects.toThrow(/segments_(rules|recalculate_after)_check/);
    }
  });

  it('rejects cross-publication relationships on either side', async () => {
    const reader = await db.subscriber.create({
      data: { publicationId: otherId, email: 'reader@example.test' },
    });
    for (const scope of [
      { subscriberId: reader.id },
      { subscriberId: reader.id, publicationId: otherId },
    ]) {
      await expect(
        db.segmentMember.create({ data: { ...member, ...scope } }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        db.segmentMembershipChange.create({
          data: { ...member, ...scope, type: 'JOINED' },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        db.subscriberTag.create({ data: { ...assignment, ...scope } }),
      ).rejects.toMatchObject({ code: 'P2003' });
    }
  });

  it('retains fixed rules and membership history without duplicating current members or tags', async () => {
    const fixed = await db.segment.create({
      data: { publicationId, name: 'Snapshot', type: 'STATIC', rules },
    });
    expect(fixed).toMatchObject({ rules, version: 1, recalculateAfter: null });
    const data = { ...member, segmentId: fixed.id };
    await db.segmentMember.create({ data });
    await expect(db.segmentMember.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    });
    await db.subscriberTag.create({ data: assignment });
    await expect(
      db.subscriberTag.create({ data: assignment }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await db.segmentMembershipChange.create({
      data: { ...data, type: 'JOINED' },
    });
    await db.segmentMember.deleteMany({ where: data });
    await db.segmentMembershipChange.create({
      data: { ...data, type: 'LEFT' },
    });
    expect(await db.segmentMembershipChange.count({ where: data })).toBe(2);

    await db.segmentMember.create({ data });
    await db.segment.delete({ where: { id: fixed.id } });
    expect(await db.segmentMember.count({ where: data })).toBe(0);
    expect(await db.segmentMembershipChange.count({ where: data })).toBe(0);
    expect(await db.subscriberTag.count({ where: assignment })).toBe(1);
    expect(
      await db.subscriber.findUniqueOrThrow({ where: { id: subscriberId } }),
    ).toMatchObject({ countryCode: null, status: 'ACTIVE' });
  });
});
