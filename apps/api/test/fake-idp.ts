import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';

import { IdTokenError, type Jwk, type JwksFetcher } from '@/modules/auth/id-token.verifier';
import { SocialAuthSettings } from '@/modules/auth/social-auth.settings';

/**
 * Proveedor de identidad falso (TASK-050): claves RSA propias, JWKS servido en memoria y tokens
 * firmados como los de Google/Apple. Los tests nunca hablan con Google ni Apple.
 */

export const GOOGLE_WEB_CLIENT_ID = '123-web.apps.googleusercontent.com';
export const GOOGLE_IOS_CLIENT_ID = '123-ios.apps.googleusercontent.com';
export const APPLE_BUNDLE_ID = 'com.example.app';
export const GOOGLE_ISS = 'https://accounts.google.com';
export const APPLE_ISS = 'https://appleid.apple.com';

export interface FakeKey {
  kid: string;
  privateKey: KeyObject;
  jwk: Jwk;
}

export function fakeKey(kid: string, modulusLength = 2048): FakeKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength });
  const jwk = publicKey.export({ format: 'jwk' }) as Jwk;
  return { kid, privateKey, jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' } };
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** JWS compacto RS256 (o con el `alg` que diga el header, para probar rechazos). */
export function signToken(
  key: FakeKey,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
): string {
  const input = `${b64({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header })}.${b64(claims)}`;
  const signature = sign('RSA-SHA256', Buffer.from(input), key.privateKey).toString('base64url');
  return `${input}.${signature}`;
}

/** JWKS en memoria por URL; cuenta las descargas para probar la caché. `down` simula la caída. */
export class FakeJwks {
  readonly keysByUrl = new Map<string, FakeKey[]>();
  fetches = 0;
  down = false;

  readonly fetcher: JwksFetcher = async (url) => {
    this.fetches += 1;
    if (this.down) throw new IdTokenError('JWKS no disponible (TimeoutError)');
    return { keys: (this.keysByUrl.get(url) ?? []).map((k) => k.jwk), maxAgeSeconds: null };
  };

  set(url: string, keys: FakeKey[]): void {
    this.keysByUrl.set(url, keys);
  }
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export function googleClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = nowSeconds();
  return {
    iss: GOOGLE_ISS,
    aud: GOOGLE_WEB_CLIENT_ID,
    azp: GOOGLE_WEB_CLIENT_ID,
    sub: '100000000000000000001',
    email: 'ana@example.com',
    email_verified: true,
    given_name: 'Ana',
    family_name: 'Gómez',
    iat: now,
    exp: now + 3600,
    ...overrides,
  };
}

export function appleClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = nowSeconds();
  return {
    iss: APPLE_ISS,
    aud: APPLE_BUNDLE_ID,
    sub: '001234.abcdef0123456789.0123',
    email: 'xyz123@privaterelay.appleid.com',
    email_verified: 'true',
    is_private_email: 'true',
    iat: now,
    exp: now + 600,
    ...overrides,
  };
}

/** Config de Google y Apple como en una instalación, para la marca dada. */
export function socialSettings(env: Record<string, string>): SocialAuthSettings {
  return new SocialAuthSettings({ get: (key: string) => env[key] } as unknown as ConfigService);
}
