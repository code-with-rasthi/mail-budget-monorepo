import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller.js';
import { StripeAccountsService } from './stripe-accounts.service.js';
import { StripeGateway } from './stripe-gateway.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';

@Module({
  controllers: [PaymentsController, StripeWebhookController],
  providers: [StripeGateway, StripeAccountsService],
})
export class PaymentsModule {}
