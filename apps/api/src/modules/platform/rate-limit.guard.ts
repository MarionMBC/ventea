import { isIPv4, isIPv6 } from 'node:net';

import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

import { AUTH_REQUEST_KEY, type AuthPrincipal } from '@/common/auth/auth.context';
import { TENANT_REQUEST_KEY } from '@/common/tenant.context';

import { SlidingWindowLimiter } from './rate-limit';

const RATE_LIMIT_KEY = 'ventea:rate-limit';
const HOUR_MS = 60 * 60 * 1000;

export interface RateLimitOptions {
  /** Contador independiente por ruta: el login no gasta cupo del registro. */
  bucket: string;
  /** Variable de entorno que fija el límite por ventana, y su valor por defecto. */
  envKey: string;
  defaultPerHour: number;
  /** Largo de la ventana en horas (default 1: el límite es por hora). */
  windowHours?: number;
  /**
   * Qué se cuenta: la IP (default), la marca del request (`tenant`, rutas de marca
   * autenticadas: el cobro de la suscripción limita por marca, no por conexión) o la sesión
   * (`principal`: el cliente o staff autenticado; exige el guard de auth antes que este).
   */
  key?: 'ip' | 'tenant' | 'principal';
}

/**
 * Límite de intentos por IP (o por marca) y por ventana. Varias reglas a la vez se pasan como
 * argumentos y se aplican todas. Usar con `@UseGuards(RateLimitGuard)`.
 */
export const RateLimit = (...options: RateLimitOptions[]) => SetMetadata(RATE_LIMIT_KEY, options);

/**
 * Contadores del proceso, uno por bucket. Provider singleton aparte del guard para que el
 * estado no dependa de cuántas instancias del guard cree Nest.
 */
@Injectable()
export class RateLimitStore {
  private readonly limiters = new Map<string, SlidingWindowLimiter>();

  limiter(bucket: string, windowMs = HOUR_MS): SlidingWindowLimiter {
    let limiter = this.limiters.get(bucket);
    if (!limiter) {
      limiter = new SlidingWindowLimiter(windowMs);
      this.limiters.set(bucket, limiter);
    }
    return limiter;
  }
}

/**
 * Anti-abuso de las rutas públicas de plataforma (registro, login de plataforma). Cuenta
 * TODO intento, válido o no: también frena a quien prueba slugs o claves.
 *
 * La IP es `req.ip`: detrás de Traefik, con `trust proxy` (main.ts), es la del cliente. Una IPv6
 * cuenta por su prefijo /64 (ver `ipRateLimitKey`).
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly store: RateLimitStore,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const rules = this.reflector.get<RateLimitOptions[] | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    if (!rules || rules.length === 0) {
      throw new Error('RateLimitGuard exige @RateLimit() en la ruta');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const now = Date.now();
    // Primero se chequean TODAS las reglas y recién después se registra el intento en cada una:
    // un pedido que frena la regla por IP no gasta cupo de la regla por marca (ni al revés).
    const checked = rules.map((options) => {
      const key =
        options.key === 'principal'
          ? principalKey(request)
          : options.key === 'tenant'
            ? tenantKey(request)
            : ipKey(request);
      const limiter = this.store.limiter(options.bucket, (options.windowHours ?? 1) * HOUR_MS);
      return { options, key, limiter, retryInMs: limiter.check(key, this.limitFor(options), now) };
    });

    // Retry-After: la MAYOR espera entre las reglas que frenan (antes no se libera el pedido).
    const blocked = checked
      .filter((rule) => rule.retryInMs !== null)
      .reduce<(typeof checked)[number] | null>(
        (worst, rule) => (worst && worst.retryInMs! >= rule.retryInMs! ? worst : rule),
        null,
      );
    if (!blocked) {
      for (const rule of checked) rule.limiter.record(rule.key, now);
      return true;
    }

    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(Math.ceil(blocked.retryInMs! / 1000)));
    // Sin la clave (IP o sesión): solo qué regla frenó, para ver ataques o topes cortos.
    this.logger.warn(`429 en ${blocked.options.bucket} (${blocked.options.key ?? 'ip'})`);
    throw new HttpException(rateLimitMessage(blocked.options.key), HttpStatus.TOO_MANY_REQUESTS);
  }

  private limitFor(options: RateLimitOptions): number {
    const raw = this.config.get<string>(options.envKey);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : options.defaultPerHour;
  }
}

function rateLimitMessage(key: RateLimitOptions['key']): string {
  if (key === 'tenant') return 'Demasiados intentos para esta marca. Intenta de nuevo más tarde.';
  // Por sesión: el tope es de la cuenta, no de la conexión.
  if (key === 'principal') return 'Demasiadas solicitudes. Intenta de nuevo en un momento.';
  return 'Demasiados intentos desde esta conexión. Intenta de nuevo más tarde.';
}

function ipKey(request: Request): string {
  return ipRateLimitKey(request.ip ?? request.socket.remoteAddress ?? 'unknown');
}

/**
 * Clave de rate limit de una IP. IPv4 (y la IPv4 mapeada `::ffff:a.b.c.d`, que es la misma
 * conexión) cuenta por dirección. IPv6 cuenta por su prefijo /64: un ISP le da a cada cliente
 * al menos un /64 y rotar direcciones dentro de él es gratis, así que contar por dirección no
 * frena a nadie. Lo que no es IP (socket raro) se cuenta tal cual.
 */
export function ipRateLimitKey(raw: string): string {
  // La zona (`fe80::1%eth0`) no es parte de la dirección.
  const ip = raw.split('%')[0]!;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped && isIPv4(mapped[1]!)) return mapped[1]!;
  if (isIPv4(ip)) return ip;
  if (!isIPv6(ip)) return raw;
  const groups = expandIPv6(ip);
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** Los 8 grupos de 16 bits de una IPv6 válida, en hex sin ceros a la izquierda. */
function expandIPv6(ip: string): string[] {
  let address = ip.toLowerCase();
  // Cola IPv4 (`64:ff9b::1.2.3.4`): pasa a dos grupos hex.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    address = `${address.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = rest ? rest.split(':') : [];
  const missing = rest === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(missing).fill('0'), ...right].map((group) =>
    Number.parseInt(group, 16).toString(16),
  );
}

function principalKey(request: Request): string {
  const principal = (request as unknown as Record<string, unknown>)[AUTH_REQUEST_KEY] as
    AuthPrincipal | undefined;
  if (!principal) {
    // Programación defensiva: `key: 'principal'` sin @CustomerAuth/@StaffAuth antes.
    throw new Error('RateLimit por sesión en una ruta sin sesión');
  }
  return `${principal.kind}:${principal.tenantId}:${principal.id}`;
}

function tenantKey(request: Request): string {
  const tenant = (request as unknown as Record<string, unknown>)[TENANT_REQUEST_KEY] as
    { tenantId: string } | undefined;
  if (!tenant) {
    // Programación defensiva: `key: 'tenant'` en una ruta fuera del TenantMiddleware.
    throw new Error('RateLimit por tenant en una ruta sin tenant');
  }
  return `tenant:${tenant.tenantId}`;
}
