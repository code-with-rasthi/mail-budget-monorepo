import { Module } from '@nestjs/common';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { CheckoutTokens } from './checkout-tokens.js';
import { PaidPlansService } from './paid-plans.service.js';
import { PaidPlansController, PaymentsController } from './payments.controller.js';
import { ReaderCheckoutController } from './reader-checkout.controller.js';
import { ReaderCheckoutService } from './reader-checkout.service.js';
import { ReaderPaymentsSyncService } from './reader-payments-sync.service.js';
import { ReaderPaymentsService } from './reader-payments.service.js';
import { ReaderPlanService } from './reader-plan.service.js';
import { ReaderSubscriptionsService } from './reader-subscriptions.service.js';
import { StripeAccountsService } from './stripe-accounts.service.js';
import { StripeGateway } from './stripe-gateway.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';

@Module({
  imports: [PublinnPlansModule],
  controllers: [
    PaymentsController,
    PaidPlansController,
    ReaderCheckoutController,
    StripeWebhookController,
  ],
  providers: [
    StripeGateway,
    StripeAccountsService,
    PaidPlansService,
    CheckoutTokens,
    ReaderCheckoutService,
    ReaderSubscriptionsService,
    ReaderPaymentsService,
    ReaderPaymentsSyncService,
    ReaderPlanService,
  ],
  exports: [ReaderCheckoutService, ReaderPlanService],
})
export class PaymentsModule {}
