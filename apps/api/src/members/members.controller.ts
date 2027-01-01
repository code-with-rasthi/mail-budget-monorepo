import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/token.service.js';
import { LimitPerUser } from '../common/limit-per-user.js';
import { pageQuerySchema, type PageQuery } from '../common/pagination.js';
import { InvitationsService } from './invitations.service.js';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationLinkSchema,
  transferOwnershipSchema,
  updateMemberSchema,
  uuidParam,
  type CreateInvitationInput,
  type AcceptInvitationInput,
  type UpdateMemberInput,
} from './members.schemas.js';
import { MembersService } from './members.service.js';

@Controller('publications/:publicationId/members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  @RequirePermission('members.manage')
  list(
    @CurrentMembership() m: Membership,
    @Query({ schema: pageQuerySchema }) page: PageQuery,
  ) {
    return this.members.list(m.publicationId, page);
  }

  @Patch(':userId')
  @RequirePermission('members.manage')
  update(
    @CurrentMembership() m: Membership,
    @Param('userId', { schema: uuidParam }) userId: string,
    @Body({ schema: updateMemberSchema }) body: UpdateMemberInput,
  ) {
    return this.members.update(m, userId, body);
  }

  /** Remove a member, or `DELETE …/members/<your id>` to leave. Rules are in member-rules.ts. */
  @Delete(':userId')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('userId', { schema: uuidParam }) userId: string,
  ) {
    await this.members.remove(m, userId);
  }
}

@Controller('publications/:publicationId/transfer-ownership')
export class OwnershipController {
  constructor(private readonly members: MembersService) {}

  /** The chosen member becomes the owner; the caller becomes an admin. */
  @Post()
  @HttpCode(200)
  @RequirePermission('publication.transfer')
  transfer(
    @CurrentMembership() m: Membership,
    @Body({ schema: transferOwnershipSchema }) body: { userId: string },
  ) {
    return this.members.transferOwnership(m, body.userId);
  }
}

@Controller('publications/:publicationId/invitations')
@RequirePermission('members.manage')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  list(@CurrentMembership() m: Membership) {
    return this.invitations.list(m.publicationId);
  }

  @Post()
  @LimitPerUser(10)
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createInvitationSchema }) body: CreateInvitationInput,
  ) {
    return this.invitations.create(m, body);
  }

  @Delete(':invitationId')
  @HttpCode(204)
  async revoke(
    @CurrentMembership() m: Membership,
    @Param('invitationId', { schema: uuidParam }) id: string,
  ) {
    await this.invitations.revoke(m, id);
  }
}

/** Account-level: the invitee isn't a member yet, so this isn't publication-scoped. */
@Controller('invitations')
export class AcceptInvitationController {
  constructor(private readonly invitations: InvitationsService) {}

  /** Counted per account: only the invited address can ask, so this protects that inbox. */
  @Post('verification')
  @UseGuards(ThrottlerGuard)
  @Throttle({
    default: { limit: 5, ttl: 10 * 60_000, getTracker: (req) => req.user.id },
  })
  @HttpCode(200)
  verify(
    @CurrentUser() user: AuthUser,
    @Body({ schema: invitationLinkSchema }) body: { token: string },
  ) {
    return this.invitations.sendVerification(user, body.token);
  }

  @Post('accept')
  @UseGuards(ThrottlerGuard)
  @Throttle({
    default: { limit: 10, ttl: 60_000, getTracker: (req) => req.user.id },
  })
  @HttpCode(200)
  accept(
    @CurrentUser() user: AuthUser,
    @Body({ schema: acceptInvitationSchema }) body: AcceptInvitationInput,
  ) {
    return this.invitations.accept(user, body);
  }
}
