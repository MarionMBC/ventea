import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SocialProvider } from '@ventea/shared';

/** Dónde publica cada proveedor sus claves y con qué `iss` firma. No es configurable a propósito. */
const PROVIDERS: Record<SocialProvider, { jwksUrl: string; issuers: readonly string[] }> = {
  google: {
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
  },
  apple: {
    jwksUrl: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
  },
};

export interface SocialProviderSettings {
  jwksUrl: string;
  issuers: readonly string[];
  /** Client IDs aceptados como `aud`. Vacío = proveedor apagado. */
  clientIds: readonly string[];
}

const list = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

/**
 * Inicio de sesión con Google / Apple (TASK-050), por instalación (env), como Square:
 *
 * - `GOOGLE_CLIENT_IDS`: client IDs OAuth de Google (web —el que usa Android—, iOS) separados por coma.
 * - `APPLE_CLIENT_IDS`: bundle id de la app iOS (y el Services ID si algún día hay Apple en la web).
 * - `SOCIAL_LOGIN_TENANT_SLUGS`: marcas que lo ofrecen; por defecto `TENANT_SLUG` (instalación de
 *   una marca, como Carolina). Una marca fuera de la lista recibe 404 y la app no muestra botones.
 *
 * No hay secretos: los client IDs son públicos (van dentro de la app).
 *
 * Supuesto: una marca por instalación. Los client IDs valen para todas las marcas de la lista, así
 * que con dos marcas en una instalación un token de la app de una entraría en la otra; antes de eso,
 * mover los client IDs a la config de cada marca (docs/white-label.md, «Límites conocidos»).
 */
@Injectable()
export class SocialAuthSettings {
  readonly google: SocialProviderSettings;
  readonly apple: SocialProviderSettings;
  readonly tenantSlugs: readonly string[];

  constructor(config: ConfigService) {
    this.google = { ...PROVIDERS.google, clientIds: list(config.get<string>('GOOGLE_CLIENT_IDS')) };
    this.apple = { ...PROVIDERS.apple, clientIds: list(config.get<string>('APPLE_CLIENT_IDS')) };
    const slugs = list(config.get<string>('SOCIAL_LOGIN_TENANT_SLUGS'));
    this.tenantSlugs = slugs.length ? slugs : list(config.get<string>('TENANT_SLUG'));
  }

  provider(provider: SocialProvider): SocialProviderSettings {
    return provider === 'google' ? this.google : this.apple;
  }

  /** El proveedor tiene client IDs y la marca está habilitada. */
  enabledFor(provider: SocialProvider, tenantSlug: string): boolean {
    return this.provider(provider).clientIds.length > 0 && this.tenantSlugs.includes(tenantSlug);
  }
}
