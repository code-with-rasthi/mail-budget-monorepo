import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { z } from 'zod';
import { Public } from '../auth/auth.decorators.js';
import { ReaderSessionsService } from './reader-sessions.service.js';
import { ReaderSignInService } from './reader-sign-in.service.js';
import { confirmLinkSchema, planSchema, requestLinkSchema, type PlanInput, type RequestLinkInput } from './readers.schemas.js';

/** Carries the value of the website's cookie. Only the web app's server sends it. */
export const READER_SESSION_HEADER = 'x-reader-session';

/**
 * Readers signing in to a published website. The website's cookie lives on its own host, so
 * the browser never sends it here: the web app's server reads it and passes the token on.
 */
@Public()
@Controller('public/sites/:publicationSlug')
export class ReadersController {
  constructor(
    private readonly signIn: ReaderSignInService,
    private readonly sessions: ReaderSessionsService,
  ) {}

  /** Emails a sign-in link. The same empty answer whether or not the address is known. */
  @Post('sign-in')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  request(@Param('publicationSlug') slug: string, @Body({ schema: requestLinkSchema }) body: RequestLinkInput) {
    return this.signIn.request(slug, body);
  }

  @Post('session')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  confirm(
    @Param('publicationSlug') slug: string,
    @Body({ schema: confirmLinkSchema }) { token }: z.infer<typeof confirmLinkSchema>,
  ) {
    return this.signIn.confirm(slug, token);
  }

  @Get('session')
  @Header('Cache-Control', 'no-store')
  account(@Param('publicationSlug') slug: string, @Headers(READER_SESSION_HEADER) token?: string) {
    return this.sessions.account(slug, token);
  }

  @Get('session/posts/:postSlug')
  @Header('Cache-Control', 'no-store')
  post(
    @Param('publicationSlug') slug: string,
    @Param('postSlug') postSlug: string,
    @Headers(READER_SESSION_HEADER) token?: string,
  ) {
    return this.sessions.post(slug, token, postSlug);
  }

  @Delete('session')
  @HttpCode(204)
  signOut(@Headers(READER_SESSION_HEADER) token?: string) {
    return this.sessions.signOut(token);
  }

  @Post('session/unsubscribe')
  @HttpCode(204)
  unsubscribe(@Param('publicationSlug') slug: string, @Headers(READER_SESSION_HEADER) token?: string) {
    return this.sessions.unsubscribe(slug, token);
  }

  @Post('session/checkout')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  checkoutToken(@Param('publicationSlug') slug: string, @Headers(READER_SESSION_HEADER) token?: string) {
    return this.sessions.checkoutToken(slug, token);
  }

  /** The reader's plan ends after the period they paid for. */
  @Post('session/plan/cancel')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(204)
  cancelPlan(
    @Param('publicationSlug') slug: string,
    @Body({ schema: planSchema }) { planId }: PlanInput,
    @Headers(READER_SESSION_HEADER) token?: string,
  ) {
    return this.sessions.cancelPlan(slug, token, planId);
  }

  /** Opens Stripe's page to enter another card. */
  @Post('session/plan/card')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  cardPage(
    @Param('publicationSlug') slug: string,
    @Body({ schema: planSchema }) { planId }: PlanInput,
    @Headers(READER_SESSION_HEADER) token?: string,
  ) {
    return this.sessions.cardPage(slug, token, planId);
  }

  /** The reader came back from that page. */
  @Post('session/plan/card/saved')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(204)
  cardSaved(
    @Param('publicationSlug') slug: string,
    @Body({ schema: planSchema }) { planId }: PlanInput,
    @Headers(READER_SESSION_HEADER) token?: string,
  ) {
    return this.sessions.cardSaved(slug, token, planId);
  }
}
