import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { CurrentUser, Public } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/token.service.js';
import { PublinnBillingService } from './publinn-billing.service.js';
import { PublinnStripe } from './publinn-stripe.js';
import { PublinnSubscriptionsService } from './publinn-subscriptions.service.js';

// No amount: the price always comes from the plans file.
const planSchema = z.strictObject({ planId: z.string().min(1).max(100) });
const changeSchema = planSchema.extend({
  quote: z.string().regex(/^\d{10}\.[0-9a-f]{16}\.[0-9a-f]{32}$/),
});

/**
 * What the signed-in person pays Publinn. Not under a publication, because the plan belongs
 * to the account: nobody can name another account here, and someone who gave their last
 * publication away can still stop paying. Buying needs a publication of their own.
 */
@Controller('account/publinn-billing')
@UseGuards(ThrottlerGuard)
@Throttle({
  default: {
    limit: 40,
    ttl: 60_000,
    getTracker: (req) => (req.user as AuthUser).id,
  },
})
export class PublinnBillingController {
  constructor(private readonly billing: PublinnBillingService) {}

  @Post('checkout')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  checkout(
    @CurrentUser() { id }: AuthUser,
    @Body({ schema: planSchema }) { planId }: z.infer<typeof planSchema>,
  ) {
    return this.billing.checkout(id, planId);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentUser() { id }: AuthUser) {
    return this.billing.refresh(id);
  }

  @Get('change')
  @Header('Cache-Control', 'private, no-store')
  preview(
    @CurrentUser() { id }: AuthUser,
    @Query({ schema: planSchema }) { planId }: z.infer<typeof planSchema>,
  ) {
    return this.billing.preview(id, planId);
  }

  @Post('change')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  change(
    @CurrentUser() { id }: AuthUser,
    @Body({ schema: changeSchema })
    { planId, quote }: z.infer<typeof changeSchema>,
  ) {
    return this.billing.change(id, planId, quote);
  }

  @Post('keep')
  @HttpCode(204)
  keep(@CurrentUser() { id }: AuthUser) {
    return this.billing.keep(id);
  }

  @Post('pay')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  pay(@CurrentUser() { id }: AuthUser) {
    return this.billing.pay(id);
  }

  @Post('portal')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  portal(@CurrentUser() { id }: AuthUser) {
    return this.billing.portal(id);
  }
}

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
