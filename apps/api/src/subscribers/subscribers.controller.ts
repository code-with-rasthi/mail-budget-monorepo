import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { Public } from '../auth/auth.decorators.js';
import { signUpSchema } from '../auth/auth.schemas.js';
import {
  subscriberListSchema,
  SubscribersService,
} from './subscribers.service.js';

const subscribeSchema = signUpSchema.pick({ email: true });
const unsubscribeSchema = z.strictObject({ token: z.string().min(1).max(512) });

@Controller('public/sites/:publicationSlug/subscribe')
export class PublicSubscriptionsController {
  constructor(private readonly subscribers: SubscribersService) {}

  @Post()
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  subscribe(
    @Param('publicationSlug') slug: string,
    @Body({ schema: subscribeSchema })
    { email }: z.infer<typeof subscribeSchema>,
  ) {
    return this.subscribers.subscribe(slug, email);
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
    @Body({ schema: unsubscribeSchema }) { token }: z.infer<typeof unsubscribeSchema>,
  ) {
    return this.subscribers.unsubscribe(token);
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
