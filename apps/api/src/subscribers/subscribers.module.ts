import { Module } from '@nestjs/common';
import {
  PublicSubscriptionsController,
  PublicUnsubscribeController,
  SubscribersController,
} from './subscribers.controller.js';
import { SubscribersService } from './subscribers.service.js';
import { UnsubscribeTokens } from './unsubscribe-tokens.js';

@Module({
  controllers: [SubscribersController, PublicSubscriptionsController, PublicUnsubscribeController],
  providers: [SubscribersService, UnsubscribeTokens],
})
export class SubscribersModule {}
