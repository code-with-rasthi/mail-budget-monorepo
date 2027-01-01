import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { setupApp } from './setup.js';

async function bootstrap() {
  const app = setupApp(
    await NestFactory.create(AppModule, { bodyParser: false }),
  );
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
