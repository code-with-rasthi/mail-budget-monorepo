import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { InvitationsService } from './invitations.service.js';
import { InvitationMailer } from './invitation-mailer.js';
import {
  AcceptInvitationController,
  InvitationsController,
  OwnershipController,
  MembersController,
} from './members.controller.js';
import { MembersService } from './members.service.js';

@Module({
  imports: [AuthModule, EmailModule],
  controllers: [
    MembersController,
    InvitationsController,
    OwnershipController,
    AcceptInvitationController,
  ],
  providers: [MembersService, InvitationsService, InvitationMailer],
})
export class MembersModule {}
