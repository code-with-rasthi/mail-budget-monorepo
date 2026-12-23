import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  createSegmentSchema,
  listSegmentsSchema,
  updateSegmentSchema,
  type CreateSegmentInput,
  type UpdateSegmentInput,
} from './segments.schemas.js';
import { SegmentsService } from './segments.service.js';

@Controller('publications/:publicationId/segments')
@RequirePermission('subscribers.manage')
export class SegmentsController {
  constructor(private readonly segments: SegmentsService) {}

  @Get()
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: listSegmentsSchema }) query: { q?: string },
  ) {
    return this.segments.list(m.publicationId, query.q);
  }

  @Post()
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createSegmentSchema }) body: CreateSegmentInput,
  ) {
    return this.segments.create(m.publicationId, m.userId, body);
  }

  @Get(':segmentId')
  overview(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    return this.segments.overview(m.publicationId, id);
  }

  @Patch(':segmentId')
  update(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
    @Body({ schema: updateSegmentSchema }) body: UpdateSegmentInput,
  ) {
    return this.segments.update(m.publicationId, id, body);
  }

  @Post(':segmentId/duplicate')
  duplicate(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    return this.segments.duplicate(m.publicationId, id, m.userId);
  }

  @Delete(':segmentId')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('segmentId', { schema: uuidParam }) id: string,
  ) {
    await this.segments.remove(m.publicationId, id);
  }
}
