import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PlanCatalog } from './plan-catalog.js';
import { publinnPlans } from './plans.js';
import { PublinnPlansController } from './publinn-plans.controller.js';
import {
  PUBLINN_PLANS,
  PublinnPlansService,
  type PublinnPlansSettings,
} from './publinn-plans.service.js';

@Module({
  controllers: [PublinnPlansController],
  providers: [
    PublinnPlansService,
    {
      provide: PUBLINN_PLANS,
      inject: [ConfigService],
      // A mistake in the plans file stops the start here, with a message that says where.
      useFactory: (config: ConfigService<Env, true>): PublinnPlansSettings => ({
        enabled: config.get('PUBLINN_PLANS_ENABLED', { infer: true }),
        paymentsReady:
          !!config.get('STRIPE_SECRET_KEY', { infer: true }) &&
          !!config.get('STRIPE_PUBLINN_WEBHOOK_SECRET', { infer: true }),
        contactEmail:
          config.get('PUBLINN_CONTACT_EMAIL', { infer: true }) ?? null,
        catalog: new PlanCatalog(publinnPlans),
      }),
    },
  ],
  exports: [PublinnPlansService, PUBLINN_PLANS],
})
export class PublinnPlansModule {}
