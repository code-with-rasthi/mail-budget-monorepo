import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { ReaderPaymentsService } from './reader-payments.service.js';
import { ReaderPlanService } from './reader-plan.service.js';
import { ReaderSubscriptionsService } from './reader-subscriptions.service.js';
import { StripeAccountsService } from './stripe-accounts.service.js';
import { StripeGateway } from './stripe-gateway.js';

/**
 * Stripe calls this. The signature proves it is Stripe; setup.ts keeps the raw body.
 * Messages can repeat and arrive in any order, so each one is only a hint to ask
 * Stripe for the current state. A failure makes Stripe send it again.
 */
@Public()
@Controller('stripe/webhook')
export class StripeWebhookController {
  constructor(
    private readonly stripe: StripeGateway,
    private readonly accounts: StripeAccountsService,
    private readonly subscriptions: ReaderSubscriptionsService,
    private readonly payments: ReaderPaymentsService,
    private readonly plans: ReaderPlanService,
  ) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: Request,
    @Headers('stripe-signature') signature?: string,
  ) {
    const event = this.stripe.readEvent(
      Buffer.isBuffer(req.body) ? req.body : undefined,
      signature,
    );
    // A production endpoint also gets test events; the key is a test key for now.
    if (!event.livemode) {
      await this.accounts.handleEvent(event);
      await this.plans.handleEvent(event);
      await this.subscriptions.handleEvent(event);
      await this.payments.handleEvent(event);
    }
    return { received: true };
  }
}
