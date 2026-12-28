import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { EmailModule } from '../email/email.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { SegmentsModule } from '../segments/segments.module.js';
import { PostsController } from './posts.controller.js';
import { PostsService } from './posts.service.js';

@Module({
  imports: [AssetsModule, EmailModule, PaymentsModule, PublinnPlansModule, SegmentsModule],
  controllers: [PostsController],
  providers: [PostsService],
})
export class PostsModule {}
