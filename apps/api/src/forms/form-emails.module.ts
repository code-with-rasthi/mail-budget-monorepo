import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { FormNotificationsService } from './form-notifications.service.js';
import {
  FormReceiversController,
  PublicFormReceiversController,
} from './form-receivers.controller.js';
import { FormReceiversService } from './form-receivers.service.js';

/** Emails about new form answers. Apart from FormsModule, so publishing and forms don't depend on email. */
@Module({
  imports: [AuthModule, EmailModule],
  controllers: [FormReceiversController, PublicFormReceiversController],
  providers: [FormReceiversService, FormNotificationsService],
})
export class FormEmailsModule {}
