import { createHash } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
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
const ACCOUNT_EXISTS = 'Ya hay una cuenta con este email. Inicia sesión con tu contraseña.';
const ACCOUNT_OTHER_PROVIDER = 'Esta cuenta se creó con otro proveedor. Entra con él.';

/** Dominios donde Google es el dueño del email (cuentas de consumidor). */
const GOOGLE_CONSUMER_DOMAINS = new Set(['gmail.com', 'googlemail.com']);
/** Dominios donde Apple es el dueño del email (iCloud). */
const APPLE_OWN_DOMAINS = new Set(['icloud.com', 'me.com', 'mac.com']);
/** Mismo margen de reloj que el verificador: el nonce vive lo que el token puede ser aceptado. */
const NONCE_SKEW_MS = 60_000;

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
 * ¿El proveedor responde por ese email lo bastante como para abrir una cuenta que ya existe?
 * Apple vale solo con su relay privado (`is_private_email`: el email es de Apple y la persona lo
 * controla) o con un email de iCloud (icloud.com, me.com, mac.com); un Apple ID con email de otro
 * dominio es un email ajeno verificado una vez, que puede haber cambiado de dueño. Google marca
 * `email_verified` igual en cuentas con email ajeno: fuera de gmail.com/googlemail.com solo vale si
 * el dominio es un Workspace gestionado (`hd`).
 */
export function providerOwnsEmail(
  provider: SocialProvider,
  email: string,
  claims: IdTokenClaims,
): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (provider === 'apple') return isTrue(claims.is_private_email) || APPLE_OWN_DOMAINS.has(domain);
  if (GOOGLE_CONSUMER_DOMAINS.has(domain)) return true;
  return typeof claims.hd === 'string' && claims.hd.toLowerCase() === domain;
}

/**
 * Inicio de sesión y registro con Google / Apple (TASK-050). Orden de búsqueda:
 *
 * 0. El nonce del pedido se consume: cada ID token entra una sola vez (un token robado no se reusa).
 * 1. Identidad ya vinculada (marca, proveedor, `sub`) → su cuenta. Apple no repite nombre y puede no
 *    repetir email: el `sub` es lo único estable.
 * 2. Email verificado por el proveedor que ya es de una cuenta de la marca → se vincula, solo si esa
 *    cuenta no tiene contraseña o ya tiene el email verificado, y el proveedor responde por el email
 *    ({@link providerOwnsEmail}). Si no → 409: quien registró la cuenta con contraseña sin probar el
 *    email podría ser un atacante esperando a la víctima (pre-hijack). `SOCIAL_ACCOUNT_EXISTS` si la
 *    cuenta tiene contraseña (entra con ella); `SOCIAL_ACCOUNT_OTHER_PROVIDER` si es solo-social.
 *    Los invitados (TASK-047) tienen un email interno: nunca coinciden, nunca se convierten.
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
    await this.consumeNonce(tenant.tenantId, provider, input.nonce, claims);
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

  /**
   * Guarda el hash del nonce hasta que el token vence; el índice único rechaza el segundo uso.
   * Los vencidos los borra `SocialNonceGc` desde el scheduler horario: la tabla no crece.
   */
  private async consumeNonce(
    tenantId: string,
    provider: SocialProvider,
    nonce: string,
    claims: IdTokenClaims,
  ): Promise<void> {
    const exp = typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now();
    try {
      await this.prisma.socialNonce.create({
        data: {
          tenantId,
          provider,
          nonceHash: createHash('sha256').update(nonce).digest('hex'),
          expiresAt: new Date(exp + NONCE_SKEW_MS),
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      this.logger.warn(`ID token de ${provider} rechazado: nonce ya usado`);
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
          select: { ...CUSTOMER_SELECT, passwordHash: true, emailVerifiedAt: true },
        });
        if (existing) {
          const canLink =
            (existing.passwordHash === null || existing.emailVerifiedAt !== null) &&
            providerOwnsEmail(provider, email, claims);
          if (!canLink) {
            // Sin contraseña no hay con qué «iniciar sesión con tu contraseña»: se entra con el
            // proveedor con el que se creó.
            throw existing.passwordHash === null
              ? new ConflictException({
                  message: ACCOUNT_OTHER_PROVIDER,
                  code: 'SOCIAL_ACCOUNT_OTHER_PROVIDER',
                })
              : new ConflictException({ message: ACCOUNT_EXISTS, code: 'SOCIAL_ACCOUNT_EXISTS' });
          }
          if (existing.emailVerifiedAt === null) {
            // El proveedor acaba de probar el email: queda verificado.
            await tx.customer.updateMany({
              where: { id: existing.id, tenantId },
              data: { emailVerifiedAt: new Date() },
            });
          }
        }
        const customer =
          // `toCustomer` arma la respuesta solo con sus campos: `passwordHash` no sale de acá.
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
