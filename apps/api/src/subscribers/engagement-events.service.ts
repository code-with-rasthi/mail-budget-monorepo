import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type {
  EngagementEventKind,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const liveDelivery = z.strictObject({
  publicationId: z.uuid(),
  subscriberId: z.uuid(),
  campaignKey: z.string().min(1).max(128),
  providerReference: z.string().min(1).max(256),
  sentAt: z.date(),
  openTracking: z.boolean(),
  clickTracking: z.boolean(),
  verifiedTracking: z.boolean().default(false),
});
const liveEvent = z.strictObject({
  providerReference: z.string().min(1).max(256),
  eventKey: z.string().min(1).max(256),
  occurredAt: z.date(),
  kind: z.enum([
    'DELIVERED',
    'OPENED',
    'CLICKED',
    'VERIFIED_CLICKED',
    'BOUNCED',
    'DEFERRED',
    'FAILED',
    'COMPLAINED',
  ]),
  permanentBounce: z.boolean().optional(),
});

@Injectable()
export class EngagementEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  canSimulate() {
    const env = this.config.get('NODE_ENV', { infer: true });
    const host = new URL(this.config.get('WEB_ORIGIN', { infer: true }))
      .hostname;
    return (
      env === 'test' ||
      (env === 'development' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(host))
    );
  }

  // Server-only contract for the future SES sender. The caller supplies the
  // acknowledged message ID, namespaced to its verified provider account/region.
  async recordLiveDelivery(input: z.input<typeof liveDelivery>) {
    const data = liveDelivery.parse(input);
    return this.prisma.$transaction(async (tx) => {
      await tx.engagementDelivery.createMany({
        data: { ...data, source: 'LIVE' },
        skipDuplicates: true,
      });
      const existing = await tx.engagementDelivery.findUnique({
        where: { providerReference: data.providerReference },
      });
      if (
        !existing ||
        existing.source !== 'LIVE' ||
        existing.publicationId !== data.publicationId ||
        existing.subscriberId !== data.subscriberId ||
        existing.campaignKey !== data.campaignKey
      )
        throw apiError(
          409,
          'delivery_conflict',
          'The provider message does not match this delivery.',
        );
      return existing.id;
    });
  }

  // Server-only contract for verified SNS notifications. No HTTP route uses
  // this method until the AWS adapter can verify the sender and topic.
  async recordLiveEvent(input: z.input<typeof liveEvent>) {
    const { providerReference, eventKey, occurredAt, kind, permanentBounce } =
      liveEvent.parse(input);
    return this.prisma.$transaction(async (tx) => {
      const delivery = await tx.engagementDelivery.findUnique({
        where: { providerReference },
      });
      if (!delivery || delivery.source !== 'LIVE') return false;
      if (kind === 'VERIFIED_CLICKED' && !delivery.verifiedTracking)
        throw apiError(
          422,
          'verification_unavailable',
          'Verified click data is unavailable for this delivery.',
        );
      const result = await tx.engagementDeliveryEvent.createMany({
        data: { deliveryId: delivery.id, eventKey, occurredAt, kind },
        skipDuplicates: true,
      });
      if (
        result.count &&
        (kind === 'COMPLAINED' || (kind === 'BOUNCED' && permanentBounce))
      ) {
        await tx.subscriber.updateMany({
          where: {
            publicationId: delivery.publicationId,
            id: delivery.subscriberId,
            status: 'ACTIVE',
          },
          data: { status: kind === 'COMPLAINED' ? 'COMPLAINED' : 'BOUNCED' },
        });
      }
      return true;
    });
  }

  async simulate(publicationId: string) {
    if (!this.canSimulate())
      throw apiError(
        403,
        'simulation_disabled',
        'Simulation is available in local development and tests.',
      );
    return this.prisma.$transaction(
      async (tx) => {
        const publication = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM publications WHERE id = ${publicationId}::uuid AND deleted_at IS NULL FOR NO KEY UPDATE
      `;
        if (!publication.length)
          throw apiError(
            404,
            'publication_not_found',
            'Publication not found.',
          );
        const subscribers = await tx.subscriber.findMany({
          where: {
            publicationId,
            status: 'ACTIVE',
            email: { endsWith: '.test' },
          },
          select: { id: true, email: true },
          orderBy: { email: 'asc' },
          take: 501,
        });
        if (subscribers.length > 500)
          throw apiError(
            422,
            'simulation_limit',
            'Use a test publication with up to 500 active .test subscribers.',
          );
        if (!subscribers.length)
          throw apiError(
            422,
            'simulation_no_subscribers',
            'Import active subscribers with .test addresses first.',
          );
        const now = Date.now();
        let deliveries = 0;
        let events = 0;
        for (let issue = 0; issue < 6; issue++) {
          const sentAt = new Date(now - (27 - issue * 4) * 86_400_000);
          const cohort = new Map(
            subscribers.map(({ id, email }) => [id, simulationCohort(email)]),
          );
          const added = await tx.engagementDelivery.createManyAndReturn({
            data: subscribers.map(({ id }) => ({
              publicationId,
              subscriberId: id,
              source: 'SIMULATED',
              campaignKey: 'engagement-demo-' + (issue + 1),
              sentAt,
              openTracking: true,
              clickTracking: true,
              verifiedTracking: true,
            })),
            skipDuplicates: true,
            select: { id: true, subscriberId: true },
          });
          const eventRows = added.flatMap(({ id, subscriberId }) =>
            simulateEvents(id, sentAt, issue, cohort.get(subscriberId)!),
          );
          if (eventRows.length)
            await tx.engagementDeliveryEvent.createMany({ data: eventRows });
          deliveries += added.length;
          events += eventRows.length;
        }
        return { subscribers: subscribers.length, deliveries, events };
      },
      { timeout: 20_000 },
    );
  }
}

function simulationCohort(email: string) {
  // The supplied numbered fixture spreads evenly across the five behaviors.
  const number = /(\d{1,6})@/.exec(email)?.[1];
  if (number !== undefined) return Number(number) % 5;
  return (
    Array.from(email).reduce(
      (sum, character) => sum + character.charCodeAt(0),
      0,
    ) % 5
  );
}

function simulateEvents(
  deliveryId: string,
  sentAt: Date,
  issue: number,
  cohort: number,
) {
  const rows: Prisma.EngagementDeliveryEventCreateManyInput[] = [];
  function add(kind: EngagementEventKind, minutes: number) {
    rows.push({
      deliveryId,
      kind,
      eventKey: kind + '-' + minutes,
      occurredAt: new Date(sentAt.getTime() + minutes * 60_000),
    });
  }
  if (cohort === 4 && issue === 5) {
    add('BOUNCED', 10);
    return rows;
  }
  if (cohort === 3 && issue % 2 === 1) {
    add('DEFERRED', 5);
    if (issue === 5) return rows;
  }
  add('DELIVERED', 15);
  if (
    cohort === 0 ||
    (cohort === 1 && issue % 2 === 0) ||
    (cohort === 4 && issue < 2)
  ) {
    add('OPENED', 22);
    add('OPENED', 28);
  }
  if (cohort === 0) {
    add('CLICKED', 32);
    add('VERIFIED_CLICKED', 40);
  } else if (cohort === 1 && issue === 4) {
    add('CLICKED', 38);
  }
  return rows;
}
