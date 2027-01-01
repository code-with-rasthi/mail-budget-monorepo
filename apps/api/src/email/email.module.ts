import { Module } from '@nestjs/common';
import { MailModule } from '@nestjs/mail';
import { AssetsModule } from '../assets/assets.module.js';
import { PublinnPlansModule } from '../publinn-plans/publinn-plans.module.js';
import { SubscribersModule } from '../subscribers/subscribers.module.js';
import { EmailConfig } from './email.config.js';
import {
  EmailSendsController,
  SendingDomainsController,
  TestEmailController,
  TestEmailsController,
} from './email.controller.js';
import { EmailEventsService } from './email-events.service.js';
import { NewsletterRenderer } from './newsletter-renderer.js';
import { NewslettersService } from './newsletters.service.js';
import { PublicationMailService } from './publication-mail.service.js';
import { SendPacer } from './send-pacer.js';
import { SenderDomainsService } from './sender-domains.service.js';
import { SubscriberMailer } from './subscriber-mailer.js';
import { WelcomeEmailsService } from './welcome-emails.service.js';

/** Builds EmailConfig on its own, so the mail transport can be made from it. */
@Module({ providers: [EmailConfig], exports: [EmailConfig] })
export class EmailConfigModule {}

/**
 * Email to subscribers: writers' sending domains in SES, newsletters, the welcome email,
 * and the delivery events that come back.
 */
@Module({
  imports: [
    EmailConfigModule,
    MailModule.forRootAsync({
      imports: [EmailConfigModule],
      inject: [EmailConfig],
      useFactory: (config: EmailConfig) => ({
        transport: config.transport,
        // For account emails, such as a password reset. Emails to subscribers and from forms
        // have their own rule, as those must not arrive twice.
        retry: { attempts: 3 },
      }),
    }),
    AssetsModule,
    PublinnPlansModule,
    SubscribersModule,
  ],
  controllers: [
    SendingDomainsController,
    EmailSendsController,
    TestEmailController,
    TestEmailsController,
  ],
  providers: [
    SenderDomainsService,
    NewslettersService,
    WelcomeEmailsService,
    NewsletterRenderer,
    SubscriberMailer,
    SendPacer,
    PublicationMailService,
    EmailEventsService,
  ],
  exports: [NewslettersService, EmailConfigModule, MailModule, SendPacer, NewsletterRenderer, SenderDomainsService, PublicationMailService],
})
export class EmailModule {}
