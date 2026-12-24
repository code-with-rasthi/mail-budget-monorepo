import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { Public } from '../auth/auth.decorators.js';
import { apiError } from '../common/errors.js';
import { pageQuerySchema } from '../common/pagination.js';
import { uuidParam } from '../members/members.schemas.js';
import {
  idempotencyKeySchema,
  submitFormSchema,
  updateFormSchema,
} from './forms.schemas.js';
import { FormsService } from './forms.service.js';

/**
 * The forms on a publication's published website and their responses.
 * Responses hold visitors' personal data, so contributors have no access.
 */
@Controller('publications/:publicationId/forms')
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  @Get()
  @RequirePermission('forms.read')
  list(@CurrentMembership() m: Membership) {
    return this.forms.list(m.publicationId);
  }

  @Get(':formId')
  @RequirePermission('forms.read')
  get(
    @CurrentMembership() m: Membership,
    @Param('formId', { schema: uuidParam }) formId: string,
  ) {
    return this.forms.get(m.publicationId, formId);
  }

  @Patch(':formId')
  @RequirePermission('forms.manage')
  update(
    @CurrentMembership() m: Membership,
    @Param('formId', { schema: uuidParam }) formId: string,
    @Body({ schema: updateFormSchema })
    body: { name?: string; acceptingSubmissions?: boolean },
  ) {
    return this.forms.update(m.publicationId, formId, body);
  }

  @Get(':formId/submissions')
  @RequirePermission('forms.read')
  submissions(
    @CurrentMembership() m: Membership,
    @Param('formId', { schema: uuidParam }) formId: string,
    @Query({ schema: pageQuerySchema })
    query: { limit: number; cursor?: string },
  ) {
    return this.forms.submissions(m.publicationId, formId, query);
  }

  @Get(':formId/submissions/:submissionId')
  @RequirePermission('forms.read')
  submission(
    @CurrentMembership() m: Membership,
    @Param('formId', { schema: uuidParam }) formId: string,
    @Param('submissionId', { schema: uuidParam }) submissionId: string,
  ) {
    return this.forms.submission(m.publicationId, formId, submissionId);
  }

  @Delete(':formId/submissions/:submissionId')
  @RequirePermission('forms.manage')
  @HttpCode(204)
  async deleteSubmission(
    @CurrentMembership() m: Membership,
    @Param('formId', { schema: uuidParam }) formId: string,
    @Param('submissionId', { schema: uuidParam }) submissionId: string,
  ) {
    await this.forms.deleteSubmission(m.publicationId, formId, submissionId);
  }
}

/** Visitors submit published forms here. No sign-in; rate limited per IP. */
@Controller('public/forms')
export class PublicFormsController {
  constructor(private readonly forms: FormsService) {}

  @Post(':formId/submissions')
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async submit(
    @Param('formId', { schema: uuidParam }) formId: string,
    @Body({ schema: submitFormSchema })
    body: { values: Record<string, unknown>; trap?: string },
    @Headers('idempotency-key') rawKey: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = idempotencyKeySchema.safeParse(rawKey);
    if (!key.success)
      throw apiError(
        400,
        'invalid_idempotency_key',
        'Idempotency-Key must be 8–200 characters',
      );
    const result = await this.forms.submit(formId, body.values, {
      idempotencyKey: key.data,
      trap: body.trap,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    res.status(result.created ? 201 : 200);
    return result.submission;
  }
}
