import { Module } from '@nestjs/common';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { PublinnWebhookController } from './publinn-billing.controller.js';
import { PublinnStripe } from './publinn-stripe.js';
import { PublinnSubscriptionsService } from './publinn-subscriptions.service.js';

/**
 * Owners paying Publinn. Readers paying owners is PaymentsModule; the two share no data.
 * Without routes, because the lead's command (set-publinn-plan.ts) uses it too.
 */
@Module({
  imports: [PublinnPlansModule],
  providers: [PublinnStripe, PublinnSubscriptionsService],
  exports: [PublinnStripe, PublinnSubscriptionsService],
})
export class PublinnBillingModule {}

@Module({
  imports: [PublinnBillingModule],
  controllers: [PublinnWebhookController],
})
export class PublinnBillingApiModule {}
