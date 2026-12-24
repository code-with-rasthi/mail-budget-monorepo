import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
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
import {
  commitSchema,
  exportSchema,
  importSchema,
  inspectSchema,
  readCsv,
} from './subscriber-transfer-csv.js';
import { SubscriberTransfersService } from './subscriber-transfers.service.js';

@Controller('publications/:publicationId/subscriber-transfers')
@RequirePermission('subscribers.import')
@UseGuards(ThrottlerGuard)
export class SubscriberTransfersController {
  constructor(
    private readonly transfers: SubscriberTransfersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private verifyOrigin(origin: string | undefined) {
    // Transfers are dashboard operations, including exports that generate a receipt.
    // Check the origin on the server even if CORS blocked reading the response.
    if (
      origin !== new URL(this.config.get('WEB_ORIGIN', { infer: true })).origin
    )
      throw apiError(
        403,
        'transfer_origin',
        'Open the dashboard to perform this transfer.',
      );
  }

  @Post('inspect')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 18, ttl: 60_000 } })
  inspect(
    @Headers('origin') origin: string | undefined,
    @Body({ schema: inspectSchema }) { csv }: z.infer<typeof inspectSchema>,
  ) {
    this.verifyOrigin(origin);
    this.transfers.assertEnabled();
    const { columns, rows, suggested } = readCsv(csv);
    return {
      columns,
      suggested,
      total: rows.length,
      sample: rows
        .slice(0, 3)
        .map((row) => row.map((value) => value.slice(0, 80))),
    };
  }

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  preview(
    @Headers('origin') origin: string | undefined,
    @CurrentMembership() membership: Membership,
    @Body({ schema: importSchema }) input: z.infer<typeof importSchema>,
  ) {
    this.verifyOrigin(origin);
    return this.transfers.preview(membership, input);
  }

  @Post(':previewId/commit')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  commit(
    @Headers('origin') origin: string | undefined,
    @CurrentMembership() membership: Membership,
    @CurrentUser() user: AuthUser,
    @Param('previewId', { schema: z.uuid() }) previewId: string,
    @Body({ schema: commitSchema }) input: z.infer<typeof commitSchema>,
  ) {
    this.verifyOrigin(origin);
    return this.transfers.commit(membership, user, previewId, input);
  }

  @Post('export')
  @RequirePermission('subscribers.export')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  export(
    @Headers('origin') origin: string | undefined,
    @CurrentMembership() membership: Membership,
    @CurrentUser() user: AuthUser,
    @Body({ schema: exportSchema }) input: z.infer<typeof exportSchema>,
  ) {
    this.verifyOrigin(origin);
    if (
      input.audience === 'records' &&
      !hasPermission(membership.role, 'subscribers.exportRecords')
    )
      throw apiError(
        403,
        'forbidden',
        'Your role cannot export audience records.',
      );
    return this.transfers.export(membership, user, input);
  }

  /** Subscriber imports for everyone who can import; the rest only for people who can export. */
  @Get('history')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  history(@CurrentMembership() membership: Membership) {
    return this.transfers.history(membership);
  }
}
