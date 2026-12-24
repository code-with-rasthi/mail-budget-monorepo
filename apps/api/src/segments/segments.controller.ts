import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  createSegmentSchema,
  listSegmentsSchema,
  previewQuerySchema,
  segmentBulkActionSchema,
  segmentMembersSchema,
  segmentRulesSchema,
  updateSegmentSchema,
  type CreateSegmentInput,
  type PreviewQuery,
  type SegmentBulkActionInput,
  type SegmentMembersQuery,
  type SegmentRules,
  type UpdateSegmentInput,
} from './segments.schemas.js';
import { SegmentsService } from './segments.service.js';
import { SegmentRulesService } from './segment-rules.service.js';

/** Requests a minute to one route. Each of these evaluates rules. */
const LimitPerUser = (limit: number) =>
  applyDecorators(
    UseGuards(ThrottlerGuard),
    Throttle({
      default: {
        limit,
        ttl: 60_000,
        getTracker: (req) => req.membership.userId,
      },
    }),
  );

@Controller('publications/:publicationId/segments')
@RequirePermission('subscribers.manage')
export class SegmentsController {
  constructor(
    private readonly segments: SegmentsService,
    private readonly rules: SegmentRulesService,
  ) {}

  @Get('options')
  @Header('Cache-Control', 'private, no-store')
  options(@CurrentMembership() m: Membership) {
    return this.segments.options(m.publicationId);
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @LimitPerUser(60)
  async preview(
    @CurrentMembership() m: Membership,
    @Body({ schema: segmentRulesSchema }) rules: SegmentRules,
    @Query({ schema: previewQuerySchema }) query: PreviewQuery,
    @Res({ passthrough: true }) response: Response,
  ) {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    response.once('close', cancel);
    try {
      return await this.rules.preview(
        m.publicationId,
        rules,
        query,
        abort.signal,
      );
    } finally {
      response.off('close', cancel);
    }
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: listSegmentsSchema }) query: { q?: string },
  ) {
    return this.segments.list(m.publicationId, query.q);
  }

  @Post()
  @LimitPerUser(30)
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createSegmentSchema }) body: CreateSegmentInput,
  ) {
    return this.segments.create(m, body);
  }

  @Get(':segmentId')
  @Header('Cache-Control', 'private, no-store')
  overview(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    return this.segments.overview(m.publicationId, id);
  }

  @Get(':segmentId/members')
  @Header('Cache-Control', 'private, no-store')
  members(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
    @Query({ schema: segmentMembersSchema }) query: SegmentMembersQuery,
  ) {
    return this.segments.members(m.publicationId, id, query);
  }

  @Patch(':segmentId')
  @LimitPerUser(30)
  update(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
    @Body({ schema: updateSegmentSchema }) body: UpdateSegmentInput,
  ) {
    return this.segments.update(m, id, body);
  }

  @Post(':segmentId/recalculate')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @LimitPerUser(20)
  recalculate(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    return this.segments.recalculate(m, id);
  }

  @Post(':segmentId/bulk')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @LimitPerUser(20)
  bulk(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
    @Body({ schema: segmentBulkActionSchema }) body: SegmentBulkActionInput,
  ) {
    return this.segments.bulkAction(m, id, body);
  }

  @Post(':segmentId/duplicate')
  duplicate(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    return this.segments.duplicate(m, id);
  }

  @Delete(':segmentId')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    await this.segments.remove(m, id);
  }
}
