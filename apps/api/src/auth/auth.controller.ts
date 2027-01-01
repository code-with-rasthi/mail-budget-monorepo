import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  InjectThrottlerStorage,
  Throttle,
  ThrottlerGuard,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { AuthService, type ClientInfo } from './auth.service.js';
import {
  loginSchema,
  signUpSchema,
  type LoginInput,
  type SignUpInput,
} from './auth.schemas.js';
import { CurrentUser, Public } from './auth.decorators.js';
import {
  clearOAuthCookie,
  clearSessionCookies,
  oauthCookieName,
  readOAuthCookie,
  REFRESH_COOKIE,
  OAUTH_COOKIE,
  safeRedirectPath,
  setOAuthCookie,
  setSessionCookies,
} from './cookies.js';
import {
  isProviderName,
  OAuthProviders,
  type ProviderName,
} from './oauth-providers.js';
import { pkceChallenge, randomToken, type AuthUser } from './token.service.js';

/** Sign-in attempts for one email address, whatever addresses they come from. */
const LOGINS_PER_EMAIL = 20;
const LOGINS_PER_EMAIL_MS = 15 * 60_000;

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  private readonly webOrigin: string;
  private readonly secureCookies: boolean;
  private readonly apiUrl: URL;

  constructor(
    private readonly auth: AuthService,
    private readonly providers: OAuthProviders,
    @InjectThrottlerStorage() private readonly attempts: ThrottlerStorage,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
    this.apiUrl = new URL(config.get('API_URL', { infer: true }));
    this.secureCookies =
      config.get('NODE_ENV', { infer: true }) === 'production';
  }

  /** Which sign-in buttons the web app should show. */
  @Public()
  @Get('providers')
  listProviders() {
    return { providers: this.providers.enabled() };
  }

  /** Sign up with email and password. Signs the new user in and returns them. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('signup')
  async signUp(
    @Body({ schema: signUpSchema }) body: SignUpInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { userId } = await this.auth.signUpWithPassword(body);
    setSessionCookies(
      res,
      await this.auth.createSession(userId, clientInfo(req)),
      this.secureCookies,
    );
    return this.auth.me(userId);
  }

  /** Log in with email and password. Returns the user and sets the session cookies. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: loginSchema }) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.limitLogins(body.email);
    const { userId } = await this.auth.loginWithPassword(body);
    setSessionCookies(
      res,
      await this.auth.createSession(userId, clientInfo(req)),
      this.secureCookies,
    );
    return this.auth.me(userId);
  }

  /** The signed-in user. Declared before ':provider' so it isn't read as a provider name. */
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  /** Step 1: send the browser to Google. `?redirectTo=/path` picks where to land afterwards. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':provider')
  start(
    @Param('provider') provider: string,
    @Query('redirectTo') redirectTo: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const name = this.requireProvider(provider);
    // Google returns to API_URL's host. Cookies are per host, so a sign-in
    // started on another name for this server (127.0.0.1 vs localhost) would
    // come back without its cookie. Move to the API_URL host first.
    if (req.headers.host !== this.apiUrl.host) {
      return res.redirect(302, `${this.apiUrl.origin}${req.originalUrl}`);
    }
    const state = randomToken();
    const verifier = randomToken();
    setOAuthCookie(
      res,
      {
        provider: name,
        state,
        verifier,
        redirectTo: safeRedirectPath(redirectTo),
      },
      this.secureCookies,
    );
    res.redirect(
      302,
      this.providers.authorizeUrl(name, state, pkceChallenge(verifier)),
    );
  }

  /** Step 2: the provider sends the browser back here with a code. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':provider/callback')
  async callback(
    @Param('provider') provider: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const name = this.requireProvider(provider);
    const state = typeof query.state === 'string' ? query.state : '';
    const tx = state
      ? readOAuthCookie(req.cookies?.[oauthCookieName(state)])
      : null;
    if (state) clearOAuthCookie(res, state, this.secureCookies);

    if (typeof query.error === 'string')
      return this.failed(res, 'access_denied');
    if (!tx || tx.provider !== name || state !== tx.state) {
      // No secrets here; this says which of the usual causes it was.
      const started = Object.keys(req.cookies ?? {}).filter((k) =>
        k.startsWith(`${OAUTH_COOKIE}_`),
      ).length;
      this.logger.warn(
        `${name} callback rejected (invalid_state): ${
          !state
            ? 'no state in the callback URL'
            : started === 0
              ? `no sign-in was started in this browser on ${req.headers.host}`
              : 'this browser started a different sign-in (it may have expired)'
        }`,
      );
      return this.failed(res, 'invalid_state');
    }
    if (typeof query.code !== 'string') return this.failed(res, 'missing_code');

    try {
      const profile = await this.providers.fetchProfile(
        name,
        query.code,
        tx.verifier,
      );
      const { userId, isNewUser } = await this.auth.signInWithOAuth(
        name,
        profile,
      );
      const tokens = await this.auth.createSession(userId, clientInfo(req));
      setSessionCookies(res, tokens, this.secureCookies);
      const joiningPublication = /^\/invitations\/[A-Za-z0-9_-]{20,200}$/.test(tx.redirectTo);
      const destination = isNewUser && !joiningPublication ? '/onboarding' : tx.redirectTo;
      res.redirect(302, `${this.webOrigin}${destination}`);
    } catch (err) {
      if (err instanceof UnauthorizedException)
        return this.failed(res, 'email_not_verified');
      this.logger.error(`${name} sign-in failed: ${(err as Error).message}`);
      return this.failed(res, 'oauth_failed');
    }
  }

  /**
   * Swap the refresh cookie for fresh tokens. The web app calls this when it gets a 401:
   * every 15 minutes per browser, and on each page a signed-out visitor opens. The limit
   * is high because a whole office can share one address.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) throw new UnauthorizedException('Not signed in');
    // On failure the cookies stay: another request may have just renewed them, and
    // clearing them here would sign the person out. A dead cookie does no harm.
    setSessionCookies(
      res,
      await this.auth.refresh(token),
      this.secureCookies,
    );
    return { ok: true };
  }

  /** Sign out this device. Works even if the access token has already expired. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (token) await this.auth.revokeByRefreshToken(token);
    clearSessionCookies(res, this.secureCookies);
  }

  /** Counts unknown addresses too, so the answer doesn't show which ones have an account. */
  private async limitLogins(email: string) {
    const { isBlocked } = await this.attempts.increment(
      `login-email:${email}`,
      LOGINS_PER_EMAIL_MS,
      LOGINS_PER_EMAIL,
      LOGINS_PER_EMAIL_MS,
      'login-email',
    );
    if (isBlocked)
      throw apiError(
        429,
        'too_many_logins',
        'Too many sign-in attempts for this email. Wait 15 minutes, or reset your password.',
      );
  }

  private requireProvider(provider: string): ProviderName {
    if (
      !isProviderName(provider) ||
      !this.providers.enabled().includes(provider)
    ) {
      throw new NotFoundException(
        `Sign-in with "${provider}" is not available`,
      );
    }
    return provider;
  }

  private failed(res: Response, reason: string) {
    res.redirect(302, `${this.webOrigin}/login?error=${reason}`);
  }
}

function clientInfo(req: Request): ClientInfo {
  return { userAgent: req.headers['user-agent'], ipAddress: req.ip };
}
