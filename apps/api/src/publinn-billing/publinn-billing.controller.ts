import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { PublinnStripe } from './publinn-stripe.js';
import { PublinnSubscriptionsService } from './publinn-subscriptions.service.js';

/**
 * Stripe calls this about Publinn's own account. It has its own address and secret, apart
 * from the one for connected accounts (StripeWebhookController). Each message is only a hint
 * to ask Stripe; a failure makes Stripe send it again.
 */
@Public()
@Controller('stripe/publinn-webhook')
export class PublinnWebhookController {
  constructor(
    private readonly stripe: PublinnStripe,
    private readonly subscriptions: PublinnSubscriptionsService,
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
    // Only test keys for now, as in StripeWebhookController.
    if (!event.livemode) await this.subscriptions.handleEvent(event);
    return { received: true };
  }
}
