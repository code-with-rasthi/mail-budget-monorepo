import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { uuidParam } from '../members/members.schemas.js';
import { MissingTableFilter } from '../prisma/missing-table.js';
import {
  scheduleSchema,
  testRecipientsSchema,
  type ScheduleInput,
} from './email.schemas.js';
import { NewslettersService } from './newsletters.service.js';
import { SenderDomainsService } from './sender-domains.service.js';

/** Checked in full by the service; this only bounds the input. */
const addressSchema = z.strictObject({
  address: z.string().trim().min(3).max(254),
});

/**
 * The address a publication's newsletters come from. Members see it in the email
 * settings; admins connect, check and remove the publication's own sending domain.
 */
@Controller('publications/:publicationId/sending-domains')
export class SendingDomainsController {
  constructor(private readonly senders: SenderDomainsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('publication.update')
  async list(@CurrentMembership() m: Membership) {
    const senders = await this.senders.list(m.publicationId);
    // The domain's DNS records and checks are only for people who manage it.
    return hasPermission(m.role, 'domains.manage')
      ? senders
      : { ...senders, domain: null };
  }

  @Post()
  @RequirePermission('domains.manage')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  add(
    @CurrentMembership() m: Membership,
    @Body({ schema: addressSchema }) body: { address: string },
  ) {
    return this.senders.add(m.publicationId, body.address);
  }

  @Patch(':domainId')
  @RequirePermission('domains.manage')
  setAddress(
    @CurrentMembership() m: Membership,
    @Param('domainId', { schema: uuidParam }) domainId: string,
    @Body({ schema: addressSchema }) body: { address: string },
  ) {
    return this.senders.setAddress(m.publicationId, domainId, body.address);
  }

  @Post(':domainId/check')
  @HttpCode(200)
  @RequirePermission('domains.manage')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  check(
    @CurrentMembership() m: Membership,
    @Param('domainId', { schema: uuidParam }) domainId: string,
  ) {
    return this.senders.check(m.publicationId, domainId);
  }

  @Delete(':domainId')
  @HttpCode(204)
  @RequirePermission('domains.manage')
  remove(
    @CurrentMembership() m: Membership,
    @Param('domainId', { schema: uuidParam }) domainId: string,
  ) {
    return this.senders.remove(m.publicationId, domainId);
  }
}

/** Newsletters sent (and being sent) to subscribers, with delivery counts. */
@Controller('publications/:publicationId/email-sends')
export class EmailSendsController {
  constructor(private readonly newsletters: NewslettersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('analytics.read')
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: z.object({ postId: uuidParam.optional() }) })
    query: { postId?: string },
  ) {
    return this.newsletters.list(m.publicationId, query.postId);
  }

  /** How many people each choice in the Send window reaches. */
  @Get('audiences')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('posts.publish')
  audiences(@CurrentMembership() m: Membership) {
    return this.newsletters.audiences(m.publicationId);
  }

  @Get(':sendId')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('analytics.read')
  get(
    @CurrentMembership() m: Membership,
    @Param('sendId', { schema: uuidParam }) sendId: string,
  ) {
    return this.newsletters.get(m.publicationId, sendId);
  }

  /** Stops an email that hasn't started going out. */
  @Post(':sendId/cancel')
  @HttpCode(200)
  @RequirePermission('posts.publish')
  cancel(
    @CurrentMembership() m: Membership,
    @Param('sendId', { schema: uuidParam }) sendId: string,
  ) {
    return this.newsletters.cancel(m.publicationId, sendId);
  }

  @Post(':sendId/reschedule')
  @HttpCode(200)
  @RequirePermission('posts.publish')
  reschedule(
    @CurrentMembership() m: Membership,
    @Param('sendId', { schema: uuidParam }) sendId: string,
    @Body({ schema: scheduleSchema }) body: ScheduleInput,
  ) {
    return this.newsletters.reschedule(m.publicationId, sendId, body);
  }

  @Post(':sendId/retry')
  @HttpCode(200)
  @RequirePermission('posts.publish')
  retry(
    @CurrentMembership() m: Membership,
    @Param('sendId', { schema: uuidParam }) sendId: string,
  ) {
    return this.newsletters.retry(m.publicationId, sendId);
  }
}

@Controller('publications/:publicationId/posts/:postId/test-email')
@UseFilters(MissingTableFilter)
export class TestEmailController {
  constructor(private readonly newsletters: NewslettersService) {}

  /** Emails the current draft to the signed-in person. */
  @Post()
  @HttpCode(200)
  @RequirePermission('posts.edit')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  send(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
  ) {
    return this.newsletters.sendTest(m, postId);
  }
}

@Controller('publications/:publicationId/posts/:postId/test-emails')
@UseFilters(MissingTableFilter)
export class TestEmailsController {
  constructor(private readonly newsletters: NewslettersService) {}

  /** Emails the current draft to other people too, so only those who may publish can. */
  @Post()
  @HttpCode(200)
  @RequirePermission('posts.publish')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  send(
    @CurrentMembership() m: Membership,
    @Param('postId', { schema: uuidParam }) postId: string,
    @Body({ schema: testRecipientsSchema }) body: { to: string[] },
  ) {
    return this.newsletters.sendTests(m, postId, body.to);
  }
}
