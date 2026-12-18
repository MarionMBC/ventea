import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { RateLimitGuard, RateLimitStore } from '@/modules/platform/rate-limit.guard';
import { RewardsModule } from '@/modules/rewards/rewards.module';

import { AuthController, StaffAuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GuestRetention } from './guest-retention.service';
import { httpJwksFetcher, IdTokenVerifier, JWKS_FETCHER } from './id-token.verifier';
import { SocialAuthService } from './social-auth.service';
import { SocialAuthSettings } from './social-auth.settings';
import { SocialNonceGc } from './social-nonce-gc.service';
import { assertJwtSecret, TokenService } from './token.service';

/**
 * Global porque `JwtAuthGuard` (que aplican `@CustomerAuth()`/`@StaffAuth()` en
 * cualquier módulo) necesita `TokenService`.
 */
@Global()
@Module({
  imports: [
    RewardsModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // Falla el arranque si el secreto no sirve para el entorno (ver assertJwtSecret).
        const secret = assertJwtSecret(
          config.get<string>('JWT_SECRET'),
          config.get<string>('NODE_ENV'),
        );
        return {
          secret,
          signOptions: { algorithm: 'HS256' },
          verifyOptions: { algorithms: ['HS256'] },
        };
      },
    }),
  ],
  controllers: [AuthController, StaffAuthController],
  providers: [
    AuthService,
    TokenService,
    GuestRetention,
    RateLimitStore,
    RateLimitGuard,
    // Inicio de sesión con Google / Apple (TASK-050). Los e2e reemplazan el fetcher del JWKS.
    SocialAuthSettings,
    SocialAuthService,
    IdTokenVerifier,
    SocialNonceGc,
    { provide: JWKS_FETCHER, useValue: httpJwksFetcher },
  ],
  exports: [TokenService, AuthService, GuestRetention, SocialAuthService, SocialNonceGc],
})
export class AuthModule {}
