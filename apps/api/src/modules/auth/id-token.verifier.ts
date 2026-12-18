import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

/**
 * Verificación de ID tokens OIDC de Google y Apple (TASK-050) con `node:crypto`, sin dependencias:
 * los dos firman con RS256 y publican sus claves como JWKS. Se exige todo: algoritmo fijo, clave
 * del JWKS por `kid`, emisor, audiencia, vencimiento y (si se pidió) nonce. Cualquier falla es un
 * {@link IdTokenError} con el motivo, para el log; al cliente nunca le llega el detalle.
 */

export interface Jwk {
  kty?: unknown;
  kid?: unknown;
  alg?: unknown;
  use?: unknown;
  n?: unknown;
  e?: unknown;
}

export interface JwksResponse {
  keys: Jwk[];
  /** `Cache-Control: max-age` de la respuesta, si vino. */
  maxAgeSeconds: number | null;
}

/** Descarga un JWKS. Inyectable: los tests usan claves propias, nunca Google/Apple reales. */
export type JwksFetcher = (url: string) => Promise<JwksResponse>;
export const JWKS_FETCHER = Symbol('JWKS_FETCHER');

export class IdTokenError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'IdTokenError';
  }
}

const FETCH_TIMEOUT_MS = 5000;

/** `fetch` real con timeout. El cuerpo tiene que ser `{ keys: [...] }`. */
export const httpJwksFetcher: JwksFetcher = async (url) => {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (error) {
    throw new IdTokenError(`JWKS no disponible (${(error as Error).name})`);
  }
  if (!response.ok) throw new IdTokenError(`JWKS respondió ${response.status}`);
  const body = (await response.json().catch(() => null)) as { keys?: unknown } | null;
  if (!body || !Array.isArray(body.keys)) throw new IdTokenError('JWKS sin "keys"');
  const maxAge = /max-age=(\d+)/i.exec(response.headers.get('cache-control') ?? '')?.[1];
  return { keys: body.keys as Jwk[], maxAgeSeconds: maxAge ? Number(maxAge) : null };
};

export interface IdTokenExpectations {
  jwksUrl: string;
  /** `iss` aceptados (Google usa dos formas). */
  issuers: readonly string[];
  /** Client IDs propios: el `aud` tiene que ser uno de estos. */
  audiences: readonly string[];
  /** Si se da, el claim `nonce` tiene que ser exactamente este (la API de clientes siempre lo da). */
  nonce?: string;
}

export type IdTokenClaims = Record<string, unknown> & { sub: string };

/** Tolerancia de reloj para `exp`, `iat` y `nbf`. */
const CLOCK_SKEW_S = 60;
/** Sin `max-age`, el JWKS se guarda una hora (Google y Apple rotan claves con días de margen). */
const DEFAULT_JWKS_TTL_S = 3600;
const MAX_JWKS_TTL_S = 24 * 3600;
/**
 * Entre dos descargas del JWKS (bien o mal) pasa al menos un minuto: un `kid` desconocido o un
 * proveedor caído no martillan al proveedor con una descarga por pedido.
 */
const REFETCH_COOLDOWN_MS = 60_000;
/**
 * Si la caché venció y la descarga falla, se siguen usando las claves viejas hasta 7 días desde la
 * última descarga buena: Google y Apple publican las claves nuevas con días de anticipación y las
 * retiradas siguen sin firmar tokens nuevos. Pasado el tope, sin JWKS no se acepta nada.
 */
const MAX_STALE_MS = 7 * 24 * 3600 * 1000;
const MIN_RSA_BITS = 2048;

/** Un valor del token para el log: acotado, nunca un claim entero. */
const brief = (value: unknown): string => String(JSON.stringify(value)).slice(0, 40);

interface CachedJwks {
  keys: Map<string, KeyObject>;
  expiresAt: number;
  fetchedAt: number;
}

function decodeSegment(segment: string, what: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new IdTokenError(`${what} no es base64url`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw new IdTokenError(`${what} no es JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new IdTokenError(`${what} no es un objeto`);
  }
  return parsed as Record<string, unknown>;
}

function toPublicKey(jwk: Jwk): KeyObject | null {
  if (jwk.kty !== 'RSA' || typeof jwk.n !== 'string' || typeof jwk.e !== 'string') return null;
  if (jwk.use !== undefined && jwk.use !== 'sig') return null;
  if (jwk.alg !== undefined && jwk.alg !== 'RS256') return null;
  try {
    const key = createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
    return (key.asymmetricKeyDetails?.modulusLength ?? 0) >= MIN_RSA_BITS ? key : null;
  } catch {
    return null;
  }
}

@Injectable()
export class IdTokenVerifier {
  private readonly logger = new Logger(IdTokenVerifier.name);
  private readonly cache = new Map<string, CachedJwks>();
  private readonly inflight = new Map<string, Promise<CachedJwks>>();
  /** Última descarga intentada por URL, haya salido bien o mal (enfriamiento). */
  private readonly attempts = new Map<string, number>();

  constructor(@Inject(JWKS_FETCHER) private readonly fetchJwks: JwksFetcher) {}

  /** Devuelve los claims si el token es válido; si no, lanza {@link IdTokenError}. */
  async verify(
    token: string,
    expect: IdTokenExpectations,
    nowMs: number = Date.now(),
  ): Promise<IdTokenClaims> {
    const parts = token.split('.');
    if (parts.length !== 3) throw new IdTokenError('no es un JWS compacto');
    const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];

    const header = decodeSegment(rawHeader, 'header');
    // Algoritmo fijo: nunca `none` ni HS256 con la clave pública como secreto.
    if (header.alg !== 'RS256') throw new IdTokenError(`alg no permitido: ${brief(header.alg)}`);
    if (typeof header.kid !== 'string' || !header.kid) throw new IdTokenError('sin kid');
    if (header.crit !== undefined) throw new IdTokenError('header crit no soportado');

    const key = await this.key(expect.jwksUrl, header.kid, nowMs);
    if (!/^[A-Za-z0-9_-]+$/.test(rawSignature)) throw new IdTokenError('firma no es base64url');
    const valid = verifySignature(
      'RSA-SHA256',
      Buffer.from(`${rawHeader}.${rawPayload}`),
      key,
      Buffer.from(rawSignature, 'base64url'),
    );
    if (!valid) throw new IdTokenError('firma inválida');

    const claims = decodeSegment(rawPayload, 'payload');
    this.checkClaims(claims, expect, nowMs);
    return claims as IdTokenClaims;
  }

  private checkClaims(
    claims: Record<string, unknown>,
    expect: IdTokenExpectations,
    nowMs: number,
  ): void {
    const now = Math.floor(nowMs / 1000);
    if (typeof claims.iss !== 'string' || !expect.issuers.includes(claims.iss)) {
      throw new IdTokenError(`iss inesperado: ${brief(claims.iss)}`);
    }

    const aud = claims.aud;
    const audiences = typeof aud === 'string' ? [aud] : Array.isArray(aud) ? aud : [];
    if (!audiences.some((a) => typeof a === 'string' && expect.audiences.includes(a))) {
      throw new IdTokenError('aud no es un client ID propio');
    }
    // OIDC Core 3.1.3.7: con varias audiencias, `azp` tiene que ser propio.
    if (audiences.length > 1 && claims.azp !== undefined) {
      if (typeof claims.azp !== 'string' || !expect.audiences.includes(claims.azp)) {
        throw new IdTokenError('azp no es un client ID propio');
      }
    }

    if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S <= now) {
      throw new IdTokenError('vencido o sin exp');
    }
    if (
      claims.iat !== undefined &&
      (typeof claims.iat !== 'number' || claims.iat - CLOCK_SKEW_S > now)
    ) {
      throw new IdTokenError('iat en el futuro');
    }
    if (
      claims.nbf !== undefined &&
      (typeof claims.nbf !== 'number' || claims.nbf - CLOCK_SKEW_S > now)
    ) {
      throw new IdTokenError('todavía no es válido (nbf)');
    }
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) {
      throw new IdTokenError('sin sub');
    }
    if (expect.nonce !== undefined && claims.nonce !== expect.nonce) {
      throw new IdTokenError('nonce distinto');
    }
  }

  private async key(url: string, kid: string, nowMs: number): Promise<KeyObject> {
    let entry = this.cache.get(url);
    if (!entry || entry.expiresAt <= nowMs) {
      entry = await this.refresh(url, entry, nowMs);
    }
    let key = entry.keys.get(kid);
    // Rotación: un kid nuevo baja otra vez el JWKS, con enfriamiento para no martillar al proveedor.
    if (!key && this.canFetch(url, nowMs)) {
      entry = await this.refresh(url, entry, nowMs);
      key = entry.keys.get(kid);
    }
    if (!key) throw new IdTokenError('kid desconocido');
    return key;
  }

  private canFetch(url: string, nowMs: number): boolean {
    const last = this.attempts.get(url);
    return last === undefined || nowMs - last >= REFETCH_COOLDOWN_MS;
  }

  /**
   * JWKS fresco si se puede bajar; si la descarga falla (o está en enfriamiento tras una falla),
   * las claves que ya había mientras no pasen {@link MAX_STALE_MS}. Sin nada usable, la falla.
   */
  private async refresh(
    url: string,
    current: CachedJwks | undefined,
    nowMs: number,
  ): Promise<CachedJwks> {
    const usable = current && nowMs - current.fetchedAt <= MAX_STALE_MS ? current : undefined;
    const pending =
      this.inflight.get(url) ?? (this.canFetch(url, nowMs) ? this.load(url, nowMs) : undefined);
    if (!pending) {
      if (usable) return usable;
      throw new IdTokenError('JWKS no disponible (enfriamiento tras una falla)');
    }
    try {
      return await pending;
    } catch (error) {
      if (!usable) throw error;
      this.logger.warn(`JWKS ${url} no se pudo renovar; se usan las claves anteriores`);
      return usable;
    }
  }

  private load(url: string, nowMs: number): Promise<CachedJwks> {
    this.attempts.set(url, nowMs);
    const promise = (async () => {
      const { keys, maxAgeSeconds } = await this.fetchJwks(url);
      const map = new Map<string, KeyObject>();
      for (const jwk of keys) {
        const key = typeof jwk.kid === 'string' ? toPublicKey(jwk) : null;
        if (key) map.set(jwk.kid as string, key);
      }
      const ttl = Math.min(maxAgeSeconds ?? DEFAULT_JWKS_TTL_S, MAX_JWKS_TTL_S);
      const entry: CachedJwks = { keys: map, expiresAt: nowMs + ttl * 1000, fetchedAt: nowMs };
      this.cache.set(url, entry);
      return entry;
    })().finally(() => this.inflight.delete(url));
    this.inflight.set(url, promise);
    return promise;
  }
}
