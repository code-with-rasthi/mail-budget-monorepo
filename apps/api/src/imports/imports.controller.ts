import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { LimitPerUser } from '../common/limit-per-user.js';
import { importRequestSchema, type ImportRequest } from './local-data.js';
import { ImportsService } from './imports.service.js';

/**
 * Explicit import of the editor's browser data (never automatic on sign-in).
 * Run it with dryRun first to see what would happen; the browser copy should
 * be kept until a real run succeeds.
 */
@Controller('publications/:publicationId/imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post()
  @RequirePermission('imports.run')
  @LimitPerUser(10)
  @HttpCode(200)
  run(
    @CurrentMembership() m: Membership,
    @Body({ schema: importRequestSchema }) body: ImportRequest,
  ) {
    return this.imports.run(m, body);
  }

  @Get()
  @RequirePermission('imports.run')
  list(@CurrentMembership() m: Membership) {
    return this.imports.list(m.publicationId);
  }
}
