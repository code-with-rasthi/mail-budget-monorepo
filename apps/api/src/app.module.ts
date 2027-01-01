import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { PublicationAccessGuard } from './access/publication-access.guard.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { CsrfGuard } from './auth/csrf.guard.js';
import { PasswordResetModule } from './auth/password-reset.module.js';
import { AuthorsModule } from './authors/authors.module.js';
import { AutomationsModule } from './automations/automations.module.js';
import { CategoriesModule } from './categories/categories.module.js';
import { HttpErrorFilter, validationException } from './common/errors.js';
import { validateEnv } from './config/env.js';
import { DomainsModule } from './domains/domains.module.js';
import { EmailModule } from './email/email.module.js';
import { FormEmailsModule } from './forms/form-emails.module.js';
import { FormsModule } from './forms/forms.module.js';
import { ImportsModule } from './imports/imports.module.js';
import { HealthModule } from './health/health.module.js';
import { MembersModule } from './members/members.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PostsModule } from './posts/posts.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PublinnBillingApiModule } from './publinn-billing/publinn-billing.module.js';
import { PublinnPlansModule } from './publinn-plans/publinn-plans.module.js';
import { PublicationsModule } from './publications/publications.module.js';
import { PublicSitesModule } from './public-sites/public-sites.module.js';
import { ReadersModule } from './readers/readers.module.js';
import { SegmentsModule } from './segments/segments.module.js';
import { SubscribersModule } from './subscribers/subscribers.module.js';
import { TemplatesModule } from './templates/templates.module.js';
import { WebsiteModule } from './website/website.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
    HealthModule,
    AuthModule,
    PasswordResetModule,
    PublicationsModule,
    MembersModule,
    AuthorsModule,
    CategoriesModule,
    PostsModule,
    TemplatesModule,
    WebsiteModule,
    PublicSitesModule,
    ReadersModule,
    FormsModule,
    FormEmailsModule,
    DomainsModule,
    EmailModule,
    SubscribersModule,
    SegmentsModule,
    PaymentsModule,
    PublinnPlansModule,
    PublinnBillingApiModule,
    ImportsModule,
    AutomationsModule,
  ],
  providers: [
    // Global guards run in this order: did the web app send this, who are you, then what can
    // you do in this publication.
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    PublicationAccessGuard,
    { provide: APP_GUARD, useExisting: PublicationAccessGuard },
    // Validates any @Body/@Query/@Param that declares a { schema } (Zod).
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        exceptionFactory: validationException,
      }),
    },
    // Every error leaves as { code, message, fieldErrors? }.
    { provide: APP_FILTER, useClass: HttpErrorFilter },
  ],
})
export class AppModule {}
