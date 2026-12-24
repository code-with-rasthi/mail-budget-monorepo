import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module.js';
import { AuthModule } from './auth.module.js';
import { PasswordResetController } from './password-reset.controller.js';
import { PasswordResetService } from './password-reset.service.js';

/** Apart from AuthModule, so sign-in doesn't depend on email. */
@Module({
  imports: [AuthModule, EmailModule],
  controllers: [PasswordResetController],
  providers: [PasswordResetService],
})
export class PasswordResetModule {}
