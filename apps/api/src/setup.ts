import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import { json } from 'express';
import type { Env } from './config/env.js';

/** App-wide HTTP setup, shared by main.ts and the e2e tests so both run the same stack. */
export function setupApp(app: INestApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  // Every API route lives under /v1; /health stays at the root for load balancers.
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  // Post bodies are rich documents; 100kb (Express's default) is too small.
  // Imports carry a whole browser library (up to 200 posts and a website).
  // Parsed first here; the general 2 MB parser then skips the parsed body.
  app.use('/v1/publications/:publicationId/imports', json({ limit: '10mb' }));
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  app.use(cookieParser());
  // credentials: the web app sends the auth cookies with fetch(..., { credentials: 'include' }).
  app.enableCors({
    origin: config.get('WEB_ORIGIN', { infer: true }),
    credentials: true,
  });
  app.enableShutdownHooks(); // closes the database pool on SIGTERM
  return app;
}
