import { Module } from '@nestjs/common';
import { PaidPlansService } from './paid-plans.service.js';
import { PaidPlansController, PaymentsController } from './payments.controller.js';
import { ReaderSubscriptionsService } from './reader-subscriptions.service.js';
import { StripeAccountsService } from './stripe-accounts.service.js';
import { StripeGateway } from './stripe-gateway.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';

@Module({
  controllers: [PaymentsController, PaidPlansController, StripeWebhookController],
  providers: [StripeGateway, StripeAccountsService, PaidPlansService, ReaderSubscriptionsService],
})
export class PaymentsModule {}
