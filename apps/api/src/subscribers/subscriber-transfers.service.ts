import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission, type Permission } from '../access/permissions.js';
import { requireMembership } from '../access/publication-access.guard.js';
import type { AuthUser } from '../auth/token.service.js';
import {
  reconcileSubscriberEnrollments,
  statusToExitReason,
} from '../automations/automation-reconciliation.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { MemberRole, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PublinnPlansService,
  type SubscriberRoom,
} from '../publinn-plans/publinn-plans.service.js';
import { recentActivityQuery } from '../segments/segment-analytics-query.js';
import { addManualMembersQuery } from '../segments/segment-membership-query.js';
import { SegmentMembershipService } from '../segments/segment-membership.service.js';
import { blockedEmailsQuery } from './do-not-send.js';
import {
  canExportEmail,
  csvLine,
  prepareRows,
  safeOptionalCell,
  type Candidate,
  type ExportInput,
  type ImportInput,
  type RowIssue,
  type SegmentColumnGroup,
  type Suppression,
} from './subscriber-transfer-csv.js';

const PREVIEW_TTL = 30 * 60_000;
const RECENT_SIGN_IN = 30 * 60_000;
const MAX_EXPORT_ROWS = 25_000;
const BATCH_SIZE = 500;
const WRITE_OPTIONS = { timeout: 20_000 };

function* batches<T>(items: T[]) {
  for (let start = 0; start < items.length; start += BATCH_SIZE)
    yield items.slice(start, start + BATCH_SIZE);
}

/** Blocking addresses is for admins; adding subscribers is for members too. */
const importPermission = ({ mode }: ImportInput): Permission =>
  mode === 'suppression' ? 'subscribers.suppress' : 'subscribers.import';

@Injectable()
export class SubscriberTransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly segments: SegmentMembershipService,
    private readonly publinnPlans: PublinnPlansService,
  ) {}

  private runTransaction<T>(
    publicationId: string,
    segmentId: string | undefined,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return segmentId
      ? this.segments.calculation(publicationId, work)
      : this.prisma.$transaction(work, WRITE_OPTIONS);
  }

  private assertManualSegment(segment: { type: string } | null | undefined) {
    if (!segment) throw apiError(404, 'segment_not_found', 'Segment not found');
    if (segment.type !== 'MANUAL')
      throw apiError(
        400,
        'invalid_segment_type',
        'Only manual segments can import subscribers.',
      );
  }

  assertEnabled() {
    if (!this.config.get('SUBSCRIBER_TRANSFERS_ENABLED', { infer: true }))
      throw apiError(
        503,
        'transfers_paused',
        'Subscriber transfers are temporarily paused.',
      );
  }

  private fingerprint(input: ImportInput) {
    // Serialize field order explicitly so an identical preview can be retried.
    // Keep inputs without a segment byte-for-byte identical to pre-segment previews.
    const { email, name, status, tier, subscribedAt, source, suppression } =
      input.mapping;
    return createHmac('sha256', this.config.get('JWT_SECRET', { infer: true }))
      .update('subscriber-transfer-preview:v1\0')
      .update(
        JSON.stringify([
          input.format,
          input.mode,
          email,
          name,
          status,
          tier,
          subscribedAt,
          source,
          suppression,
          input.csv,
          ...(input.segmentId ? [input.segmentId] : []),
        ]),
      )
      .digest('hex');
  }

  private async lockPublication(
    tx: Prisma.TransactionClient,
    publicationId: string,
  ) {
    // Serialize transfers for this publication. Ordinary subscriber inserts can
    // still take a foreign-key key-share lock and the email constraint handles races.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM publications
      WHERE id = ${publicationId}::uuid AND deleted_at IS NULL
      FOR NO KEY UPDATE
    `;
    if (!rows.length)
      throw apiError(404, 'publication_not_found', 'Publication not found.');
  }

  private async requireRecentAccess(
    tx: Prisma.TransactionClient,
    membership: Membership,
    user: AuthUser,
    permission: Permission,
  ) {
    // Hold the membership and session until the commit finishes. A role change
    // or sign-out that wins the lock takes effect before this transfer can write.
    const [member] = await tx.$queryRaw<{ role: MemberRole }[]>`
      SELECT role FROM publication_members
      WHERE publication_id = ${membership.publicationId}::uuid
        AND user_id = ${user.id}::uuid AND status = 'ACTIVE'
      FOR SHARE
    `;
    if (!member || !hasPermission(member.role, permission))
      throw apiError(
        403,
        'forbidden',
        'You no longer have access to this transfer.',
      );

    const [session] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM sessions
      WHERE id = ${user.sessionId}::uuid AND user_id = ${user.id}::uuid
        AND revoked_at IS NULL AND expires_at > now()
        AND created_at >= ${new Date(Date.now() - RECENT_SIGN_IN)}
      FOR SHARE
    `;
    if (!session)
      throw apiError(
        403,
        'transfer_sign_in_required',
        'Sign in again to confirm this transfer.',
      );
  }

  private async limit(
    tx: Prisma.TransactionClient,
    publicationId: string,
    operation: string[],
    perMinute: number,
  ) {
    const count = await tx.subscriberTransfer.count({
      where: {
        publicationId,
        operation: { in: operation },
        createdAt: { gte: new Date(Date.now() - 60_000) },
      },
    });
    if (count >= perMinute)
      throw apiError(
        429,
        'rate_limited',
        'Too many transfers for this publication. Wait a minute and try again.',
      );
  }

  async preview(membership: Membership, input: ImportInput) {
    this.assertEnabled();
    if (!hasPermission(membership.role, importPermission(input)))
      throw apiError(
        403,
        'forbidden',
        'Only Admins and the Owner can apply a do-not-send list.',
      );
    const { total, candidates, issues } = prepareRows(input);
    const { publicationId, userId } = membership;
    return this.runTransaction(publicationId, input.segmentId, async (tx) => {
      await this.lockPublication(tx, publicationId);
      // The role may have changed while this waited for its turn.
      await requireMembership(
        tx,
        publicationId,
        userId,
        importPermission(input),
      );
      await this.limit(tx, publicationId, ['audience', 'suppression'], 12);
      await tx.subscriberTransfer.deleteMany({
        where: {
          publicationId,
          completedAt: null,
          expiresAt: { lte: new Date() },
        },
      });
      if (input.segmentId) {
        const segment = await tx.segment.findUnique({
          where: { publicationId, id: input.segmentId, systemKey: null },
          select: { type: true },
        });
        this.assertManualSegment(segment);
      }
      let eligible: number[] = [];
      for (const batch of batches(candidates)) {
        const found = await tx.subscriber.findMany({
          where: {
            publicationId,
            email: { in: batch.map(({ email }) => email) },
          },
          select: { id: true, email: true, status: true },
        });
        const existing = new Map(found.map((reader) => [reader.email, reader]));
        const members = new Set(
          input.segmentId
            ? (
                await tx.segmentMember.findMany({
                  where: {
                    publicationId,
                    segmentId: input.segmentId,
                    subscriberId: { in: found.map(({ id }) => id) },
                  },
                  select: { subscriberId: true },
                })
              ).map(({ subscriberId }) => subscriberId)
            : [],
        );
        const missingEmails =
          input.mode === 'audience'
            ? batch
                .filter(
                  ({ email, existingOnly }) =>
                    !existingOnly && !existing.has(email),
                )
                .map(({ email }) => email)
            : [];
        const doNotSend = new Set(
          missingEmails.length
            ? (
                await tx.$queryRaw<{ email: string }[]>(
                  blockedEmailsQuery(publicationId, missingEmails),
                )
              ).map(({ email }) => email)
            : [],
        );
        for (const { row, email, existingOnly } of batch) {
          const reader = existing.get(email);
          if (!reader) {
            if (existingOnly) issues.push({ row, code: 'excluded' });
            else if (doNotSend.has(email))
              issues.push({ row, code: 'blocked' });
            else eligible.push(row);
          } else if (reader.status !== 'ACTIVE')
            issues.push({
              row,
              code: 'blocked',
              ...(reader.status === 'UNSUBSCRIBED' && {
                reason: 'unsubscribed',
              }),
            });
          else if (
            input.segmentId ? members.has(reader.id) : input.mode === 'audience'
          )
            issues.push({ row, code: 'existing' });
          // Negative marks a current subscriber for a segment. The commit adds
          // them, but never creates them again if they were deleted meanwhile.
          else eligible.push(input.segmentId ? -row : row);
        }
      }
      const room =
        input.mode === 'audience'
          ? await this.publinnPlans.subscriberRoom(tx, publicationId, {
              lock: false,
            })
          : null;
      // Positive rows are new readers; those already here take no extra place.
      const tooMany = new Set(
        room ? eligible.filter((row) => row > 0).slice(room.left) : [],
      );
      eligible = eligible.filter((row) => !tooMany.has(row));
      for (const row of tooMany) issues.push({ row, code: 'limit' });
      const expiresAt = new Date(Date.now() + PREVIEW_TTL);
      const { id } = await tx.subscriberTransfer.create({
        data: {
          publicationId,
          actorId: userId,
          format: input.format,
          operation: input.mode,
          fingerprint: this.fingerprint(input),
          eligibleRows: eligible,
          expiresAt,
        },
        select: { id: true },
      });
      return {
        id,
        expiresAt,
        total,
        ready: eligible.length,
        issues: issues.sort((a, b) => a.row - b.row),
        ...(tooMany.size && { planLimit: room!.message }),
      };
    });
  }

  async commit(
    membership: Membership,
    user: AuthUser,
    id: string,
    input: ImportInput,
  ) {
    this.assertEnabled();
    const { publicationId, userId } = membership;
    return this.runTransaction(publicationId, input.segmentId, async (tx) => {
      await this.lockPublication(tx, publicationId);
      await this.requireRecentAccess(
        tx,
        membership,
        user,
        importPermission(input),
      );
      const record = await tx.subscriberTransfer.findFirst({
        where: {
          id,
          publicationId,
          actorId: userId,
          operation: { in: ['audience', 'suppression'] },
        },
      });
      if (!record)
        throw apiError(404, 'transfer_not_found', 'Import preview not found.');
      if (record.completedAt) return record.result;
      if (!record.expiresAt || record.expiresAt <= new Date())
        throw apiError(
          410,
          'preview_expired',
          'This preview expired. Review the file again.',
        );
      const fingerprint = this.fingerprint(input);
      if (
        record.fingerprint?.length !== fingerprint.length ||
        !timingSafeEqual(
          Buffer.from(record.fingerprint, 'hex'),
          Buffer.from(fingerprint, 'hex'),
        )
      )
        throw apiError(
          409,
          'preview_changed',
          'The file or mapping changed. Create a new preview.',
        );
      if (input.segmentId) {
        const segment = await this.segments.lock(
          tx,
          publicationId,
          input.segmentId,
        );
        this.assertManualSegment(segment);
      }

      const plan = prepareRows(input);
      const approved = new Set(record.eligibleRows);
      const candidates = plan.candidates.filter(
        ({ row }) => approved.has(row) || approved.has(-row),
      );
      const issues: RowIssue[] = [];
      let applied = 0;
      const room =
        input.mode === 'audience'
          ? await this.publinnPlans.subscriberRoom(tx, publicationId, {
              lock: true,
            })
          : null;
      const missed = (row: number, tooMany: Set<number>): RowIssue => ({
        row,
        code: tooMany.has(row) ? 'limit' : 'changed',
      });
      const joinedAt = new Date();
      // No do_not_send check here: deleting subscribers cancels open previews
      // under the publication lock, so a preview cannot outlive a delete.
      for (const batch of batches(candidates)) {
        if (input.segmentId) {
          const toCreate = batch.filter(({ row }) => approved.has(row));
          const { tooMany } = await this.addReaders(tx, toCreate, room, (row) =>
            this.newSubscriber(publicationId, id, input.format, row),
          );
          const joined = new Set(
            (
              await tx.$queryRaw<{ email: string }[]>(
                addManualMembersQuery(
                  publicationId,
                  input.segmentId,
                  batch.map(({ email }) => email),
                  joinedAt,
                ),
              )
            ).map(({ email }) => email),
          );
          applied += joined.size;
          for (const row of batch)
            if (!joined.has(row.email)) issues.push(missed(row.row, tooMany));
        } else if (input.mode === 'audience') {
          const { inserted, tooMany } = await this.addReaders(
            tx,
            batch,
            room,
            (row) => this.newSubscriber(publicationId, id, input.format, row),
          );
          applied += inserted.size;
          for (const row of batch)
            if (!inserted.has(row.email)) issues.push(missed(row.row, tooMany));
        } else {
          const inserted = new Set(
            (
              await tx.subscriber.createManyAndReturn({
                data: batch.map((row) =>
                  this.newSubscriber(publicationId, id, input.format, row),
                ),
                skipDuplicates: true,
                select: { email: true },
              })
            ).map(({ email }) => email),
          );
          const pending = batch.filter(({ email }) => !inserted.has(email));
          const reasons = new Set(
            pending.map(({ status }) => status as Suppression),
          );
          for (const status of reasons) {
            const matching = pending.filter((row) => row.status === status);
            const updatedRows = await tx.subscriber.updateManyAndReturn({
              where: {
                publicationId,
                status: 'ACTIVE',
                email: { in: matching.map(({ email }) => email) },
              },
              data: {
                status,
                ...(status === 'UNSUBSCRIBED'
                  ? { unsubscribedAt: new Date() }
                  : {}),
              },
              select: { id: true, email: true },
            });
            if (updatedRows.length) {
              await reconcileSubscriberEnrollments(tx, {
                publicationId,
                subscriberIds: updatedRows.map(({ id: subId }) => subId),
                reason: statusToExitReason(status),
              });
            }
            const updated = new Set(updatedRows.map(({ email }) => email));
            applied += updated.size;
            for (const row of matching)
              if (!updated.has(row.email))
                issues.push({ row: row.row, code: 'changed' });
          }
          applied += inserted.size;
        }
      }
      const result = {
        applied,
        skipped: plan.total - applied,
        issues: issues.map(({ row, code }) => ({ row, code })),
        ...(room &&
          issues.some(({ code }) => code === 'limit') && {
            planLimit: room.message,
          }),
      };
      await tx.subscriberTransfer.update({
        where: { id },
        data: {
          completedAt: new Date(),
          result,
          fingerprint: null,
          eligibleRows: [],
          expiresAt: null,
        },
      });
      return result;
    });
  }

  /** Adds new readers until the owner's plan is full. `tooMany`: the rows that didn't fit. */
  private async addReaders(
    tx: Prisma.TransactionClient,
    rows: Candidate[],
    room: SubscriberRoom | null,
    data: (row: Candidate) => Prisma.SubscriberCreateManyInput,
  ) {
    const inserted = new Set<string>();
    let next = 0;
    // Addresses that signed up meanwhile take no place, so it may need another round.
    while (next < rows.length && (!room || room.left > 0)) {
      const chunk = rows.slice(next, room ? next + room.left : undefined);
      next += chunk.length;
      const added = await tx.subscriber.createManyAndReturn({
        data: chunk.map(data),
        skipDuplicates: true,
        select: { email: true },
      });
      for (const { email } of added) inserted.add(email);
      if (room) room.left -= added.length;
    }
    return {
      inserted,
      tooMany: new Set(rows.slice(next).map(({ row }) => row)),
    };
  }

  private newSubscriber(
    publicationId: string,
    importId: string,
    format: string,
    row: Candidate,
  ) {
    return {
      publicationId,
      email: row.email,
      name: row.name,
      status: row.status,
      source: 'IMPORT' as const,
      ...(row.status === 'UNSUBSCRIBED' ? { unsubscribedAt: new Date() } : {}),
      ...(row.originalSubscribedAt
        ? { subscribedAt: new Date(row.originalSubscribedAt) }
        : {}),
      metadata: {
        transfer: {
          importId,
          format,
          originalSubscribedAt: row.originalSubscribedAt ?? null,
          originalSource: row.originalSource ?? null,
        },
      },
    };
  }

  async history({ publicationId, role }: Membership) {
    const receipts = await this.prisma.subscriberTransfer.findMany({
      where: {
        publicationId,
        completedAt: { not: null },
        ...(!hasPermission(role, 'subscribers.export') && {
          operation: 'audience',
        }),
      },
      orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
      take: 30,
      select: {
        id: true,
        actorId: true,
        operation: true,
        format: true,
        completedAt: true,
        result: true,
      },
    });
    return receipts.map(({ result, ...receipt }) => {
      const counts =
        result && typeof result === 'object' && !Array.isArray(result)
          ? result
          : {};
      const { applied, skipped, count, omitted } = counts;
      return { ...receipt, result: { applied, skipped, count, omitted } };
    });
  }

  async export(membership: Membership, user: AuthUser, input: ExportInput) {
    this.assertEnabled();
    const { publicationId, userId } = membership;
    const records = input.audience === 'records';
    return this.runTransaction(publicationId, input.segmentId, async (tx) => {
      await this.lockPublication(tx, publicationId);
      await this.requireRecentAccess(
        tx,
        membership,
        user,
        records ? 'subscribers.exportRecords' : 'subscribers.export',
      );
      await this.limit(tx, publicationId, ['export', 'export_records'], 4);
      if (input.segmentId) {
        const segment = await tx.segment.findUnique({
          where: { publicationId, id: input.segmentId },
          select: { id: true },
        });
        if (!segment)
          throw apiError(404, 'segment_not_found', 'Segment not found');
      }
      const q = input.q?.replace(/[\\%_]/g, '\\$&');
      const asOf = new Date(
        Math.min(
          Date.now(),
          input.cursor ? Date.parse(input.cursor.asOf) : Date.now(),
        ),
      );
      const where: Prisma.SubscriberWhereInput = {
        publicationId,
        createdAt: { lte: asOf },
        ...(input.segmentId
          ? {
              segmentMemberships: {
                some: {
                  publicationId,
                  segmentId: input.segmentId,
                  joinedAt: { lte: asOf },
                },
              },
            }
          : {}),
        ...(records ? {} : { status: 'ACTIVE', tier: 'FREE' }),
        ...(input.tier ? { tier: input.tier } : {}),
        id: { in: input.ids, gt: input.cursor?.after },
        ...(q
          ? {
              OR: [
                { email: { contains: q, mode: 'insensitive' } },
                { name: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      if (!records && input.tier === 'PAID')
        throw apiError(
          422,
          'free_only_export',
          'Select All or Free to export an eligible free audience.',
        );
      // PostgreSQL believes a newly filled segment is empty until its statistics
      // catch up, and then compares every member with every subscriber.
      if (input.segmentId)
        await tx.$executeRaw`SET LOCAL enable_nestloop = off`;
      const readers = await tx.subscriber.findMany({
        where,
        take: MAX_EXPORT_ROWS + 1,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          email: true,
          name: true,
          status: true,
          tier: true,
          source: true,
          subscribedAt: true,
          metadata: true,
        },
      });
      const hasMore = readers.length > MAX_EXPORT_ROWS;
      if (hasMore) readers.pop();

      const segmentFormat =
        Boolean(input.segmentId) && input.format === 'generic';
      const groups = new Set<SegmentColumnGroup>(
        segmentFormat
          ? (input.segmentColumns ?? ['identity', 'subscription'])
          : [],
      );
      const includeEmail = !segmentFormat || groups.has('identity');
      let omitted = 0;
      const exportable = includeEmail
        ? readers.filter((reader) => {
            if (canExportEmail(reader.email)) return true;
            omitted++;
            return false;
          })
        : readers;
      const activity =
        groups.has('activity') && exportable.length
          ? new Map(
              (
                await tx.$queryRaw<
                  { id: string; opens: number | null; clicks: number | null }[]
                >(
                  recentActivityQuery(
                    publicationId,
                    exportable.map(({ id }) => id),
                    asOf,
                  ),
                )
              ).map(({ id, opens, clicks }) => [id, { opens, clicks }]),
            )
          : undefined;

      let output: string[];
      if (segmentFormat) {
        output = [
          csvLine([
            ...(groups.has('identity') ? ['email', 'name'] : []),
            ...(groups.has('subscription')
              ? ['tier', 'status', 'subscribed_at']
              : []),
            ...(groups.has('activity') ? ['opens_30d', 'clicks_30d'] : []),
          ]),
        ];
        for (const reader of exportable) {
          const stats = activity?.get(reader.id);
          output.push(
            csvLine([
              ...(groups.has('identity')
                ? [reader.email, safeOptionalCell(reader.name)]
                : []),
              ...(groups.has('subscription')
                ? [
                    reader.tier,
                    reader.status,
                    reader.subscribedAt.toISOString(),
                  ]
                : []),
              ...(groups.has('activity')
                ? [
                    stats?.opens?.toString() ?? '',
                    stats?.clicks?.toString() ?? '',
                  ]
                : []),
            ]),
          );
        }
      } else {
        output = [
          csvLine(
            input.format === 'beehiiv'
              ? ['email', 'Name', 'Original Signup Date']
              : [
                  'email',
                  'name',
                  'status',
                  'tier',
                  'original_source',
                  'original_signup_date',
                ],
          ),
        ];
        for (const reader of exportable) {
          const metadata = reader.metadata;
          const transfer =
            metadata && typeof metadata === 'object' && !Array.isArray(metadata)
              ? metadata.transfer
              : null;
          const details =
            transfer && typeof transfer === 'object' && !Array.isArray(transfer)
              ? transfer
              : null;
          const signup = details
            ? typeof details.originalSubscribedAt === 'string'
              ? details.originalSubscribedAt
              : ''
            : reader.subscribedAt.toISOString();
          const name = safeOptionalCell(reader.name);
          const source =
            typeof details?.originalSource === 'string'
              ? details.originalSource
              : reader.source;
          output.push(
            csvLine(
              input.format === 'beehiiv'
                ? [reader.email, name, safeOptionalCell(signup)]
                : [
                    reader.email,
                    name,
                    reader.status,
                    reader.tier,
                    safeOptionalCell(source),
                    safeOptionalCell(signup),
                  ],
            ),
          );
        }
      }

      const count = exportable.length;
      await tx.subscriberTransfer.create({
        data: {
          publicationId,
          actorId: userId,
          format: input.format,
          operation: records ? 'export_records' : 'export',
          completedAt: new Date(),
          result: { count, omitted },
        },
      });
      const last = readers.at(-1);
      const next =
        hasMore && last ? { after: last.id, asOf: asOf.toISOString() } : null;
      return { csv: output.join(''), count, omitted, next };
    });
  }
}
