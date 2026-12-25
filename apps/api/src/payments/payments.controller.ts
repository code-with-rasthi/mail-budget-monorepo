import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { connectSchema, type ConnectInput } from './payments.schemas.js';
import { StripeAccountsService } from './stripe-accounts.service.js';

@Controller('publications/:publicationId/payments')
@RequirePermission('payments.connect')
export class PaymentsController {
  constructor(private readonly accounts: StripeAccountsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  status(@CurrentMembership() m: Membership) {
    return this.accounts.status(m.publicationId);
  }

  /** The link opens the owner's private Stripe page, so it is never cached. */
  @Post('connect')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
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
