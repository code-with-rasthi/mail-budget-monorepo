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
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { uuidParam } from '../members/members.schemas.js';
import { PaidPlansService } from './paid-plans.service.js';
import {
  connectSchema,
  createPlanSchema,
  paymentHistorySchema,
  updatePlanSchema,
  type ConnectInput,
  type PaymentHistoryQuery,
  type PlanInput,
} from './payments.schemas.js';
import { ReaderPaymentsService } from './reader-payments.service.js';
import { StripeAccountsService } from './stripe-accounts.service.js';

@Controller('publications/:publicationId/payments')
@RequirePermission('plans.manage')
export class PaymentsController {
  constructor(
    private readonly accounts: StripeAccountsService,
    private readonly payments: ReaderPaymentsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  status(@CurrentMembership() m: Membership) {
    return this.accounts.status(m.publicationId);
  }

  @Get('overview')
  @Header('Cache-Control', 'private, no-store')
  overview(@CurrentMembership() m: Membership) {
    return this.payments.overview(m.publicationId);
  }

  @Get('history')
  @Header('Cache-Control', 'private, no-store')
  history(
    @CurrentMembership() m: Membership,
    @Query({ schema: paymentHistorySchema }) query: PaymentHistoryQuery,
  ) {
    return this.payments.history(m.publicationId, query);
  }

  @Get('payout')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('payments.connect')
  payout(@CurrentMembership() m: Membership) {
    return this.accounts.payout(m);
  }

  /** The link opens the owner's private Stripe page, so it is never cached. */
  @Post('connect')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('payments.connect')
  @UseGuards(ThrottlerGuard)
  @Throttle({
    default: {
      limit: 20,
      ttl: 60_000,
      getTracker: (req) => req.membership.userId,
    },
  })
  connect(
    @CurrentMembership() m: Membership,
    @Body({ schema: connectSchema }) body: ConnectInput,
  ) {
    return this.accounts.connect(m, body);
  }
}

@Controller('publications/:publicationId/paid-plans')
@RequirePermission('plans.manage')
export class PaidPlansController {
  constructor(private readonly plans: PaidPlansService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentMembership() m: Membership) {
    return this.plans.list(m.publicationId);
  }

  @Post()
  create(
    @CurrentMembership() m: Membership,
    @Body({ schema: createPlanSchema }) body: PlanInput,
  ) {
    return this.plans.create(m, body);
  }

  @Patch(':planId')
  update(
    @CurrentMembership() m: Membership,
    @Param('planId', { schema: uuidParam }) id: string,
    @Body({ schema: updatePlanSchema }) body: PlanInput,
  ) {
    return this.plans.update(m, id, body);
  }

  @Post(':planId/live')
  @HttpCode(200)
  setLive(
    @CurrentMembership() m: Membership,
    @Param('planId', { schema: uuidParam }) id: string,
  ) {
    return this.plans.setLive(m, id);
  }

  @Post(':planId/draft')
  @HttpCode(200)
  setDraft(
    @CurrentMembership() m: Membership,
    @Param('planId', { schema: uuidParam }) id: string,
  ) {
    return this.plans.setDraft(m, id);
  }

  @Delete(':planId')
  @HttpCode(204)
  async remove(
    @CurrentMembership() m: Membership,
    @Param('planId', { schema: uuidParam }) id: string,
  ) {
    await this.plans.remove(m, id);
  }
}
