import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './cookies.js';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * Global guard: a request that changes something with the staff cookies must come from the
 * web app. SameSite cookies aren't enough: writers' websites on <slug>.SITE_DOMAIN count as
 * the same site as this API, and CORS only stops them from reading the answer.
 * Requests without these cookies and the /v1/public routes, which never read them, pass.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly webOrigin: string;

  constructor(config: ConfigService<Env, true>) {
    this.webOrigin = new URL(config.get('WEB_ORIGIN', { infer: true })).origin;
  }

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (
      SAFE_METHODS.includes(req.method) ||
      req.originalUrl.startsWith('/v1/public/') ||
      !(req.cookies?.[ACCESS_COOKIE] || req.cookies?.[REFRESH_COOKIE]) ||
      this.fromWebApp(req)
    )
      return true;
    throw apiError(403, 'wrong_origin', 'Open the dashboard to do this.');
  }

  private fromWebApp({ headers }: Request): boolean {
    if (headers.origin !== undefined) return headers.origin === this.webOrigin;
    // Browsers send Origin with every change, so these are for scripts and unusual browsers.
    const site = headers['sec-fetch-site'];
    if (site !== undefined) return site === 'same-origin' || site === 'none';
    // Other websites can't send JSON without asking first, and CORS refuses them.
    const type = headers['content-type']?.split(';')[0].trim().toLowerCase();
    return type === 'application/json';
  }
}
