import { Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/auth.decorators.js';
import { AutomationFormConfirmationsService } from './automation-form-confirmations.service.js';

const confirmFormAutomationSchema = z.strictObject({
  token: z.string().trim().min(1, 'Confirmation token is required').max(512),
});

/**
 * Public confirmation endpoint for form-triggered automations.
 * Only POST consumes a proof; GET is not accepted so link scanners never consume proofs.
 */
@Controller('public/automation-confirmations')
@Public()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class AutomationFormConfirmationsController {
  constructor(private readonly confirmations: AutomationFormConfirmationsService) {}

  @Post()
  @HttpCode(200)
  confirm(
    @Body({ schema: confirmFormAutomationSchema }) body: { token: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.confirmations.confirm(body.token);
  }
}
