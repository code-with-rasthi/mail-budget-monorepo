import { Module } from '@nestjs/common';
import {
  PublicSubscriptionsController,
  SubscribersController,
} from './subscribers.controller.js';
import { SubscribersService } from './subscribers.service.js';

@Module({
  controllers: [SubscribersController, PublicSubscriptionsController],
  providers: [SubscribersService],
})
export class SubscribersModule {}
