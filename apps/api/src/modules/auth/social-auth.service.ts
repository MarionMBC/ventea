import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  CustomerAuthResponse,
  SocialProvider,
  SocialSignInInput,
  TenantContext,
} from '@ventea/shared';

import { CUSTOMER_SELECT, toCustomer } from '@/modules/customers/customer.mapper';
import { RewardsService } from '@/modules/rewards/rewards.service';
import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { isUniqueViolation } from '@/prisma/prisma-errors';
import { PRISMA } from '@/prisma/prisma.module';

import { IdTokenError, IdTokenVerifier, type IdTokenClaims } from './id-token.verifier';
import { SocialAuthSettings } from './social-auth.settings';
import { TokenService } from './token.service';

const UNAVAILABLE = 'Inicio de sesión con este proveedor no disponible';
const TOKEN_INVALID = 'No se pudo verificar la cuenta del proveedor';
const EMAIL_UNVERIFIED = 'El proveedor no confirmó tu email';

type CustomerRow = Parameters<typeof toCustomer>[0];

/** Claim de texto, recortado y acotado; null si no viene o queda vacío. */
function textClaim(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, max);
  return text || null;
}

/** Apple manda `email_verified` como string (`"true"`), Google como boolean. */
function isTrue(value: unknown): boolean {
  return value === true || value === 'true';
}

/**
 * Inicio de sesión y registro con Google / Apple (TASK-050). Orden de búsqueda:
 *
 * 1. Identidad ya vinculada (marca, proveedor, `sub`) → su cuenta. Apple no repite nombre y puede no
 *    repetir email: el `sub` es lo único estable.
 * 2. Email verificado por el proveedor que ya es de una cuenta de la marca → se vincula. Los
 *    invitados (TASK-047) tienen un email interno: nunca coinciden, nunca se convierten.
 * 3. Si no, cuenta nueva sin contraseña, con el bono de registro como `/auth/register`.
 *
 * Sin email verificado no se vincula ni se crea: quien controle el email todavía no lo probó.
 */
@Injectable()
export class SocialAuthService {
  private readonly logger = new Logger(SocialAuthService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    private readonly tokens: TokenService,
    private readonly rewards: RewardsService,
    private readonly settings: SocialAuthSettings,
    private readonly verifier: IdTokenVerifier,
  ) {}

  /** Para `GET /api/tenant`: qué botones puede mostrar la app de la marca. */
  availability(tenantSlug: string): { google: boolean; apple: boolean } {
    return {
      google: this.settings.enabledFor('google', tenantSlug),
      apple: this.settings.enabledFor('apple', tenantSlug),
    };
  }

  async signIn(
    tenant: TenantContext,
    provider: SocialProvider,
    input: SocialSignInInput,
  ): Promise<CustomerAuthResponse> {
    if (!this.settings.enabledFor(provider, tenant.slug)) {
      throw new NotFoundException({ message: UNAVAILABLE, code: 'SOCIAL_LOGIN_UNAVAILABLE' });
    }

    const claims = await this.verify(provider, input);
    const customer = await this.findOrCreate(tenant.tenantId, provider, claims, input);

    const tokens = await this.tokens.issuePair({
      subject: customer.id,
      tenantId: tenant.tenantId,
      kind: 'customer',
    });
    return { ...tokens, customer: toCustomer(customer) };
  }

  private async verify(provider: SocialProvider, input: SocialSignInInput): Promise<IdTokenClaims> {
    const settings = this.settings.provider(provider);
    try {
      return await this.verifier.verify(input.idToken, {
        jwksUrl: settings.jwksUrl,
        issuers: settings.issuers,
        audiences: settings.clientIds,
        nonce: input.nonce,
      });
    } catch (error) {
      if (!(error instanceof IdTokenError)) throw error;
      // El motivo va al log (nunca el token); al cliente, un mensaje fijo.
      this.logger.warn(`ID token de ${provider} rechazado: ${error.message}`);
      throw new UnauthorizedException({ message: TOKEN_INVALID, code: 'SOCIAL_TOKEN_INVALID' });
    }
  }

  private async findOrCreate(
    tenantId: string,
    provider: SocialProvider,
    claims: IdTokenClaims,
    input: SocialSignInInput,
    retried = false,
  ): Promise<CustomerRow> {
    const subject = claims.sub;
    const linked = await this.prisma.customerIdentity.findFirst({
      where: { tenantId, provider, subject },
      select: { customer: { select: CUSTOMER_SELECT } },
    });
    if (linked) return linked.customer;

    const email = textClaim(claims.email, 254)?.toLowerCase() ?? null;
    if (!email || !isTrue(claims.email_verified)) {
      throw new BadRequestException({ message: EMAIL_UNVERIFIED, code: 'SOCIAL_EMAIL_UNVERIFIED' });
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.customer.findFirst({
          where: { tenantId, email, isGuest: false },
          select: CUSTOMER_SELECT,
        });
        const customer =
          existing ??
          (await tx.customer.create({
            data: {
              tenantId,
              email,
              passwordHash: null,
              firstName: input.firstName ?? textClaim(claims.given_name, 80),
              lastName: input.lastName ?? textClaim(claims.family_name, 80),
              emailVerifiedAt: new Date(),
            },
            select: CUSTOMER_SELECT,
          }));
        await tx.customerIdentity.create({
          data: { tenantId, customerId: customer.id, provider, subject, email },
        });
        if (!existing) await this.rewards.grantSignupBonus(tx, tenantId, customer.id);
        return customer;
      });
    } catch (error) {
      // Dos pedidos a la vez (doble toque, dos dispositivos): el otro ya creó la cuenta o el
      // vínculo. Una segunda vuelta la encuentra por el `sub` o por el email.
      if (isUniqueViolation(error) && !retried) {
        return this.findOrCreate(tenantId, provider, claims, input, true);
      }
      throw error;
    }
  }
}
