import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  guestCheckoutSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  type AuthTokens,
  type CustomerAuthResponse,
  type GuestCheckoutInput,
  type LoginInput,
  type RefreshTokenInput,
  type RegisterInput,
  type StaffAuthResponse,
  type TenantContext,
} from '@ventea/shared';

import { CurrentTenant } from '@/common/tenant.context';
import { ZodValidationPipe } from '@/common/zod-validation.pipe';
import { RateLimit, RateLimitGuard } from '@/modules/platform/rate-limit.guard';

import { AuthService } from './auth.service';

/** Auth de clientes de la app. Todo acotado al tenant del request. */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /**
   * Registro y login son públicos: tope generoso por IP (IPv6 por /64) contra el abuso y la
   * enumeración de cuentas (409 del registro), sin molestar a un local con Wi-Fi compartido.
   */
  @Post('register')
  @RateLimit({
    bucket: 'auth-register',
    envKey: 'AUTH_REGISTER_RATE_LIMIT_PER_HOUR',
    defaultPerHour: 60,
  })
  @UseGuards(RateLimitGuard)
  register(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(registerSchema)) input: RegisterInput,
  ): Promise<CustomerAuthResponse> {
    return this.auth.register(tenant, input);
  }

  /**
   * Checkout como invitado (TASK-047): misma respuesta que el registro, con
   * `customer.isGuest = true`. Pública y sin contraseña: cada alta es una fila, así que tope
   * por IP (IPv6 por /64; holgado para el Wi-Fi del local o un CGNAT) y otro por marca, que
   * acota lo que crea quien rota IPs.
   */
  @Post('guest')
  @RateLimit(
    {
      bucket: 'auth-guest',
      envKey: 'AUTH_GUEST_RATE_LIMIT_PER_HOUR',
      defaultPerHour: 60,
    },
    {
      bucket: 'auth-guest-tenant',
      envKey: 'AUTH_GUEST_TENANT_RATE_LIMIT_PER_HOUR',
      defaultPerHour: 500,
      key: 'tenant',
    },
  )
  @UseGuards(RateLimitGuard)
  guest(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(guestCheckoutSchema)) input: GuestCheckoutInput,
  ): Promise<CustomerAuthResponse> {
    return this.auth.guest(tenant, input);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @RateLimit({
    bucket: 'auth-login',
    envKey: 'AUTH_LOGIN_RATE_LIMIT_PER_HOUR',
    defaultPerHour: 120,
  })
  @UseGuards(RateLimitGuard)
  login(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(loginSchema)) input: LoginInput,
  ): Promise<CustomerAuthResponse> {
    return this.auth.login(tenant, input);
  }

  /** Sirve para sesiones de cliente y de staff: el `kind` sale del propio token. */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(refreshTokenSchema)) input: RefreshTokenInput,
  ): Promise<AuthTokens> {
    return this.auth.refresh(tenant, input.refreshToken);
  }
}

/** Login del staff de la marca (panel). */
@ApiTags('auth')
@Controller('staff/auth')
export class StaffAuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(loginSchema)) input: LoginInput,
  ): Promise<StaffAuthResponse> {
    return this.auth.staffLogin(tenant, input);
  }
}
