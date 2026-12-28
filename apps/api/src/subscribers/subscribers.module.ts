import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import {
  PublicSubscriptionsController,
  PublicUnsubscribeController,
  SubscribersController,
} from './subscribers.controller.js';
import { SubscribersService } from './subscribers.service.js';
import { UnsubscribeTokens } from './unsubscribe-tokens.js';
import { OnboardingTokens } from './onboarding-tokens.js';
import { SubscriberOnboardingService } from './subscriber-onboarding.service.js';
import { SubscriberTransfersController } from './subscriber-transfers.controller.js';
import { SubscriberTransfersService } from './subscriber-transfers.service.js';

@Module({
  imports: [PaymentsModule, PublinnPlansModule, SegmentsModule],
  controllers: [
    SubscribersController,
    PublicSubscriptionsController,
    PublicUnsubscribeController,
    SubscriberTransfersController,
  ],
  providers: [
    SubscribersService,
    UnsubscribeTokens,
    OnboardingTokens,
    SubscriberOnboardingService,
    SubscriberTransfersService,
  ],
  exports: [SubscribersService, UnsubscribeTokens],
})
export class SubscribersModule {}
