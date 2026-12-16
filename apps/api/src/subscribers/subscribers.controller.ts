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
import { type z } from 'zod';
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

@Controller('publications/:publicationId/subscribers')
export class SubscribersController {
  constructor(private readonly subscribers: SubscribersService) {}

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
