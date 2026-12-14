import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AssetsModule } from '../assets/assets.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { OAuthProviders } from './oauth-providers.js';
import { TokenService } from './token.service.js';

@Module({
  // Limits are set per route on signup/login; this is only the default.
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    AssetsModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, TokenService, OAuthProviders, AuthGuard],
  // AuthGuard is registered globally in AppModule, so guard order lives in one place.
  exports: [AuthService, TokenService, AuthGuard],
})
export class AuthModule {}
