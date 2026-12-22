import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { EngagementEventsService } from './engagement-events.service.js';
import {
  pageSchema,
  previewSchema,
  saveSchema,
  updateSchema,
} from './engagement-rules.js';
import { EngagementSegmentsService } from './engagement-segments.service.js';

const versionSchema = z.strictObject({
  version: z.number().int().min(1).max(2_147_483_646),
});

@Controller('publications/:publicationId/engagement-segments')
@RequirePermission('subscribers.manage')
@UseGuards(ThrottlerGuard)
export class EngagementSegmentsController {
  constructor(
    private readonly segments: EngagementSegmentsService,
    private readonly events: EngagementEventsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private checkOrigin(origin?: string) {
    if (
      origin !== new URL(this.config.get('WEB_ORIGIN', { infer: true })).origin
    )
      throw apiError(
        403,
        'engagement_origin',
        'Open the dashboard to manage engagement segments.',
      );
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentMembership() m: Membership) {
    return this.segments.list(m.publicationId);
  }

  @Post('simulate')
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  simulate(
    @CurrentMembership() m: Membership,
    @Headers('origin') origin?: string,
  ) {
    this.checkOrigin(origin);
    return this.events.simulate(m.publicationId);
  }

  @Post('preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  preview(
    @CurrentMembership() m: Membership,
    @Headers('origin') origin: string | undefined,
    @Body({ schema: previewSchema }) input: z.infer<typeof previewSchema>,
  ) {
    this.checkOrigin(origin);
    return this.segments.preview(m.publicationId, input);
  }

  @Post()
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  create(
    @CurrentMembership() m: Membership,
    @Headers('origin') origin: string | undefined,
    @Body({ schema: saveSchema }) input: z.infer<typeof saveSchema>,
  ) {
    this.checkOrigin(origin);
    return this.segments.create(m, input);
  }

  @Get(':id/members')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  members(
    @CurrentMembership() m: Membership,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: pageSchema }) { page }: z.infer<typeof pageSchema>,
  ) {
    return this.segments.members(m.publicationId, id, page);
  }

  @Post(':id/edit')
  @HttpCode(200)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  update(
    @CurrentMembership() m: Membership,
    @Headers('origin') origin: string | undefined,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateSchema }) input: z.infer<typeof updateSchema>,
  ) {
    this.checkOrigin(origin);
    return this.segments.update(m.publicationId, id, input);
  }

  @Post(':id/archive')
  @HttpCode(204)
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  archive(
    @CurrentMembership() m: Membership,
    @Headers('origin') origin: string | undefined,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: versionSchema }) { version }: z.infer<typeof versionSchema>,
  ) {
    this.checkOrigin(origin);
    return this.segments.archive(m.publicationId, id, version);
  }

  @Post(':id/export')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  export(
    @CurrentMembership() m: Membership,
    @CurrentUser() user: AuthUser,
    @Headers('origin') origin: string | undefined,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: versionSchema }) { version }: z.infer<typeof versionSchema>,
  ) {
    this.checkOrigin(origin);
    if (!hasPermission(m.role, 'subscribers.transfer'))
      throw apiError(403, 'forbidden', 'Your role cannot export subscribers.');
    return this.segments.export(m, user, id, version);
  }
}
