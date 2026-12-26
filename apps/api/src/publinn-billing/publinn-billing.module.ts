import { Module } from '@nestjs/common';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import {
  PublinnBillingController,
  PublinnWebhookController,
} from './publinn-billing.controller.js';
import { PublinnBillingService } from './publinn-billing.service.js';
import { PublinnStripe } from './publinn-stripe.js';
import { PublinnSubscriptionsService } from './publinn-subscriptions.service.js';

/**
 * Owners paying Publinn. Readers paying owners is PaymentsModule; the two share no data.
 * Without routes, because the lead's command (set-publinn-plan.ts) uses it too.
 */
@Module({
  imports: [PublinnPlansModule],
  providers: [
    PublinnStripe,
    PublinnSubscriptionsService,
    PublinnBillingService,
  ],
  exports: [PublinnStripe, PublinnSubscriptionsService, PublinnBillingService],
})
export class PublinnBillingModule {}

@Module({
  imports: [PublinnBillingModule],
  controllers: [PublinnBillingController, PublinnWebhookController],
})
export class PublinnBillingApiModule {}
