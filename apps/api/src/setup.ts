import type { INestApplication } from '@nestjs/common';
import type { CorsOptionsDelegate } from '@nestjs/common/interfaces/external/cors-options.interface.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import { json, raw } from 'express';
import { useVisitorIp } from './common/visitor-ip.js';
import type { Env } from './config/env.js';

/**
 * App-wide HTTP setup, shared by main.ts and the e2e tests so both run the same stack.
 * Create the app with { bodyParser: false }: Nest's default also reads HTML form bodies,
 * which any website can send here without asking. The parsers we need are below.
 */
export function setupApp(app: INestApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  // First, so everything after it sees the visitor's own address in req.ip.
  app.use(useVisitorIp);
  // Every API route lives under /v1; /health stays at the root for load balancers.
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  // Post bodies are rich documents; 100kb (Express's default) is too small.
  // Imports carry a whole browser library (up to 200 posts and a website).
  // Parsed first here; the general 2 MB parser then skips the parsed body.
  app.use('/v1/publications/:publicationId/imports', json({ limit: '10mb' }));
  // Stripe signs the exact bytes it sent, so these must not be parsed.
  app.use(
    ['/v1/stripe/webhook', '/v1/stripe/publinn-webhook'],
    raw({ type: '*/*', limit: '1mb' }),
  );
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  app.use(cookieParser());
  // credentials: the web app sends the auth cookies with fetch(..., { credentials: 'include' }).
  // Published sites live on their own hosts (slug subdomains, custom domains), so the
  // cookie-less /v1/public routes, such as the subscribe form, accept any origin.
  const webOrigin = config.get('WEB_ORIGIN', { infer: true });
  const cors: CorsOptionsDelegate<{ url?: string }> = (req, callback) => {
    const isPublic = req.url?.startsWith('/v1/public/') ?? false;
    callback(
      null,
      isPublic
        ? { origin: true, credentials: false }
        : { origin: webOrigin, credentials: true },
    );
  };
  app.enableCors(cors);
  app.enableShutdownHooks(); // closes the database pool on SIGTERM
  return app;
}
