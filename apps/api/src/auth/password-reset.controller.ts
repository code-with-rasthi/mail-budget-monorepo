import {
  Body,
  Controller,
  HttpCode,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import type { Env } from '../config/env.js';
import { Public } from './auth.decorators.js';
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  type ForgotPasswordInput,
  type ResetPasswordInput,
} from './auth.schemas.js';
import { clearSessionCookies } from './cookies.js';
import { PasswordResetService } from './password-reset.service.js';

@Public()
@UseGuards(ThrottlerGuard)
@Controller('auth')
export class PasswordResetController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly resets: PasswordResetService,
    config: ConfigService<Env, true>,
  ) {
    this.secureCookies =
      config.get('NODE_ENV', { infer: true }) === 'production';
  }

  /** Emails a reset link. The same empty answer whether or not the account exists. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(204)
  forgot(@Body({ schema: forgotPasswordSchema }) body: ForgotPasswordInput) {
    this.resets.request(body.email);
  }

  /** Sets a new password from an emailed link. Does not sign in. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(204)
  async reset(
    @Body({ schema: resetPasswordSchema }) body: ResetPasswordInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.resets.reset(body);
    clearSessionCookies(res, this.secureCookies);
  }
}
