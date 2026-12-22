import { Module } from '@nestjs/common';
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
import { EngagementSegmentsController } from './engagement-segments.controller.js';
import { EngagementSegmentsService } from './engagement-segments.service.js';
import { EngagementEventsService } from './engagement-events.service.js';

@Module({
  controllers: [
    SubscribersController,
    PublicSubscriptionsController,
    PublicUnsubscribeController,
    SubscriberTransfersController,
    EngagementSegmentsController,
  ],
  providers: [
    SubscribersService,
    UnsubscribeTokens,
    OnboardingTokens,
    SubscriberOnboardingService,
    SubscriberTransfersService,
    EngagementSegmentsService,
    EngagementEventsService,
  ],
  exports: [UnsubscribeTokens, EngagementEventsService],
})
export class SubscribersModule {}
