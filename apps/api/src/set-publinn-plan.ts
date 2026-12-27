// Gives an account a Publinn plan without paying. For the lead, see docs/publinn-plans.md:
//   node dist/set-publinn-plan.js <email>                                    shows the plan
//   node dist/set-publinn-plan.js <email> <plan id> [--subscribers <number>] says what would change
//   … --apply                                                                changes it
//   … --apply --stop-paying                                                  and ends what they pay in Stripe
import { parseArgs } from 'node:util';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { validateEnv } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PublinnBillingModule } from './publinn-billing/publinn-billing.module.js';
import { PublinnBillingService } from './publinn-billing/publinn-billing.service.js';
import type { AccountPlan } from './publinn-plans/plan-catalog.js';
import { PublinnPlansService } from './publinn-plans/publinn-plans.service.js';

// Not AppModule: that would also start the newsletter and refresh workers.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    PublinnBillingModule,
  ],
})
class SetPlanModule {}

const describe = ({ id, subscriberLimit }: AccountPlan) =>
  `${id} (${subscriberLimit === null ? 'no subscriber limit' : `up to ${subscriberLimit} subscribers`})`;

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      subscribers: { type: 'string' },
      apply: { type: 'boolean', default: false },
      'stop-paying': { type: 'boolean', default: false },
    },
  });
  const [email, planId, ...rest] = positionals;
  if (!email || rest.length)
    throw new Error(
      'Use: node dist/set-publinn-plan.js <email> [<plan id>] [--subscribers <number>] [--stop-paying] [--apply]',
    );
  if (!planId && (values.apply || values.subscribers !== undefined))
    throw new Error('Say which plan: <email> <plan id>.');
  if (
    values.subscribers !== undefined &&
    !/^[1-9]\d{0,8}$/.test(values.subscribers)
  )
    throw new Error('--subscribers needs a whole number, such as 500000.');

  const app = await NestFactory.createApplicationContext(SetPlanModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });
  try {
    const plans = app.get(PublinnPlansService);
    const { before, after, used, publications, paying, gift } = await app
      .get(PublinnBillingService)
      .give(
        {
          email,
          planId,
          subscriberLimit:
            values.subscribers === undefined
              ? undefined
              : Number(values.subscribers),
        },
        { apply: values.apply, stopPaying: values['stop-paying'] },
      );
    console.log(
      `${email}: ${used} subscribers in ${publications} publications`,
    );
    console.log(`Plan now: ${describe(before)}`);
    if (paying)
      console.log(
        `They pay ${paying.price} a month for ${paying.planName} through Stripe (${paying.stripeSubscriptionId}).`,
      );
    if (!after) return;
    console.log(`New plan: ${describe(after)}`);
    if (after.subscriberLimit !== null && used > after.subscriberLimit)
      console.log(
        'Careful: they have more subscribers than this plan holds, so emails to their readers pause.',
      );
    if (paying && gift)
      console.log(
        !values['stop-paying']
          ? 'Careful: they would go on paying for a plan they no longer need. Add --stop-paying to end it.'
          : `Their payments ${values.apply ? 'ended' : 'end'} now. Nothing is paid back; if you want that, do it in Stripe.`,
      );
    if (!plans.enabled)
      console.log(
        'Plans are switched off on this server, so no plan has an effect yet.',
      );
    console.log(
      values.apply ? 'Saved.' : 'Nothing was changed. Add --apply to save it.',
    );
  } finally {
    await app.close();
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
