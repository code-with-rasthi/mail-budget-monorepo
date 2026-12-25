import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { StripeAccountsService } from './stripe-accounts.service.js';

/** Stripe calls this. The signature proves it is Stripe; setup.ts keeps the raw body. */
@Public()
@Controller('stripe/webhook')
export class StripeWebhookController {
  constructor(private readonly accounts: StripeAccountsService) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: Request,
    @Headers('stripe-signature') signature?: string,
  ) {
    await this.accounts.handleEvent(
      Buffer.isBuffer(req.body) ? req.body : undefined,
      signature,
    );
    return { received: true };
  }
}
