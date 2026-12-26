import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../auth/auth.decorators.js';
import {
  checkoutSchema,
  checkoutStatusSchema,
  type CheckoutInput,
  type CheckoutStatusInput,
} from './payments.schemas.js';
import { ReaderCheckoutService } from './reader-checkout.service.js';

/** The plan screen of a published website. Readers have no account: the sign-up's token says who it is. */
@Public()
@UseGuards(ThrottlerGuard)
@Controller('public/sites/:publicationSlug')
export class ReaderCheckoutController {
  constructor(private readonly checkout: ReaderCheckoutService) {}

  @Get('plans')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  plans(@Param('publicationSlug') slug: string) {
    return this.checkout.plans(slug);
  }

  @Post('checkout')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  start(
    @Param('publicationSlug') slug: string,
    @Body({ schema: checkoutSchema }) body: CheckoutInput,
  ) {
    return this.checkout.start(slug, body);
  }

  @Post('checkout/status')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  status(
    @Param('publicationSlug') slug: string,
    @Body({ schema: checkoutStatusSchema }) { token }: CheckoutStatusInput,
  ) {
    return this.checkout.status(slug, token);
  }
}
