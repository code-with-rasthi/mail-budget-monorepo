import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import { addDomainSchema } from './domains.schemas.js';
import { DomainsService } from './domains.service.js';

/**
 * A publication's own website domain. Every member can see it; owners and
 * admins add, check and remove it.
 */
@Controller('publications/:publicationId/domains')
export class DomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Get()
  @RequirePermission('publication.read')
  list(@CurrentMembership() m: Membership) {
    return this.domains.list(m.publicationId);
  }

  @Post()
  @RequirePermission('domains.manage')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  add(
    @CurrentMembership() m: Membership,
    @Body({ schema: addDomainSchema }) body: { hostname: string },
  ) {
    return this.domains.add(m.publicationId, body.hostname);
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
    return this.domains.check(m.publicationId, domainId);
  }

  /** Checks live whether the main domain forwards to the site. Changes nothing. */
  @Get(':domainId/forwarding')
  @RequirePermission('publication.read')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  forwarding(
    @CurrentMembership() m: Membership,
    @Param('domainId', { schema: uuidParam }) domainId: string,
  ) {
    return this.domains.forwarding(m.publicationId, domainId);
  }

  @Delete(':domainId')
  @HttpCode(204)
  @RequirePermission('domains.manage')
  remove(
    @CurrentMembership() m: Membership,
    @Param('domainId', { schema: uuidParam }) domainId: string,
  ) {
    return this.domains.remove(m.publicationId, domainId);
  }
}
