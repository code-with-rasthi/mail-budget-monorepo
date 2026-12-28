import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PublicSitesModule } from '../public-sites/public-sites.module.js';
import { SubscribersModule } from '../subscribers/subscribers.module.js';
import { ReaderSessionsService } from './reader-sessions.service.js';
import { ReaderSignInService } from './reader-sign-in.service.js';
import { ReadersController } from './readers.controller.js';

@Module({
  imports: [AuthModule, EmailModule, PaymentsModule, PublicSitesModule, SubscribersModule],
  controllers: [ReadersController],
  providers: [ReaderSignInService, ReaderSessionsService],
})
export class ReadersModule {}
