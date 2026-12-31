import { Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/auth.decorators.js';
import {
  AutomationFormConfirmationsService,
  invalidConfirmation,
} from './automation-form-confirmations.service.js';

const confirmFormAutomationSchema = z.strictObject({
  token: z.string().trim().min(1).max(512),
});

/**
 * Public confirmation endpoint for form-triggered automations.
 * Only POST consumes a proof; GET is not accepted so link scanners never consume proofs.
 * Every invalid or malformed body returns the same generic error with Cache-Control: no-store.
 */
@Controller('public/automation-confirmations')
@Public()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class AutomationFormConfirmationsController {
  constructor(private readonly confirmations: AutomationFormConfirmationsService) {}

  @Post()
  @HttpCode(200)
  confirm(@Body() rawBody: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = confirmFormAutomationSchema.safeParse(rawBody);
    if (!parsed.success) throw invalidConfirmation();
    return this.confirmations.confirm(parsed.data.token);
  }
}
