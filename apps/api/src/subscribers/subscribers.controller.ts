import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { Public } from '../auth/auth.decorators.js';
import { signUpSchema } from '../auth/auth.schemas.js';
import { submitFormSchema } from '../forms/forms.schemas.js';
import { SubscriberOnboardingService } from './subscriber-onboarding.service.js';
import {
  subscriberListSchema,
  SubscribersService,
} from './subscribers.service.js';

const subscribeSchema = signUpSchema.pick({ email: true });
const unsubscribeSchema = z.strictObject({ token: z.string().min(1).max(512) });
const onboardingSchema = submitFormSchema.safeExtend({
  token: z.string().min(1).max(1024),
});
const onboardingPathHeader = 'X-Subscriber-Onboarding-Path';
const onboardingTokenHeader = 'X-Subscriber-Onboarding-Token';
const checkoutTokenHeader = 'X-Subscriber-Checkout-Token';

@Controller('public/sites/:publicationSlug/subscribe')
export class PublicSubscriptionsController {
  constructor(
    private readonly subscribers: SubscribersService,
    private readonly onboarding: SubscriberOnboardingService,
  ) {}

  @Post()
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header(
    'Access-Control-Expose-Headers',
    `${onboardingPathHeader}, ${onboardingTokenHeader}, ${checkoutTokenHeader}`,
  )
  @HttpCode(204)
  async subscribe(
    @Param('publicationSlug') slug: string,
    @Body({ schema: subscribeSchema })
    { email }: z.infer<typeof subscribeSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { onboarding, checkoutToken } = await this.subscribers.subscribe(slug, email);
    if (onboarding) {
      res.setHeader(onboardingPathHeader, onboarding.path);
      res.setHeader(onboardingTokenHeader, onboarding.token);
    }
    if (checkoutToken) res.setHeader(checkoutTokenHeader, checkoutToken);
  }

  @Post('onboarding')
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  completeOnboarding(
    @Param('publicationSlug') slug: string,
    @Body({ schema: onboardingSchema })
    { token, values }: z.infer<typeof onboardingSchema>,
  ) {
    return this.onboarding.complete(slug, token, values);
  }
}

@Controller('public/unsubscribe')
export class PublicUnsubscribeController {
  constructor(private readonly subscribers: SubscribersService) {}

  @Post()
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  unsubscribe(
    @Body({ schema: unsubscribeSchema })
    { token }: z.infer<typeof unsubscribeSchema>,
  ) {
    return this.subscribers.unsubscribe(token);
  }

  /**
   * RFC 8058 one-click unsubscribe: Gmail, Yahoo and Apple Mail POST here (form body
   * "List-Unsubscribe=One-Click") from the List-Unsubscribe header of a newsletter.
   * Not throttled per IP: mail providers send these from a few shared addresses.
   */
  @Post('one-click')
  @Public()
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  async oneClick(
    @Query({ schema: unsubscribeSchema.loose() })
    { token }: z.infer<typeof unsubscribeSchema>,
  ) {
    await this.subscribers.unsubscribe(token);
    return { unsubscribed: true };
  }
}

@Controller('publications/:publicationId/subscribers')
export class SubscribersController {
  constructor(private readonly subscribers: SubscribersService) {}

  @Post(':subscriberId/unsubscribe-link')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('subscribers.manage')
  @HttpCode(200)
  unsubscribeLink(
    @CurrentMembership() { publicationId }: Membership,
    @Param('subscriberId', { schema: z.uuid() }) subscriberId: string,
  ) {
    return this.subscribers.unsubscribeLink(publicationId, subscriberId);
  }

  @Get('summary')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('analytics.read')
  summary(@CurrentMembership() { publicationId }: Membership) {
    return this.subscribers.summary(publicationId);
  }

  @Get(':subscriberId/interests')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('subscribers.manage')
  interests(
    @CurrentMembership() { publicationId }: Membership,
    @Param('subscriberId', { schema: z.uuid() }) subscriberId: string,
  ) {
    return this.subscribers.interests(publicationId, subscriberId);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('subscribers.manage')
  list(
    @CurrentMembership() { publicationId }: Membership,
    @Query({ schema: subscriberListSchema })
    query: z.infer<typeof subscriberListSchema>,
  ) {
    return this.subscribers.list(publicationId, query);
  }
}
