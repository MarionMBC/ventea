import { createHmac, timingSafeEqual } from 'node:crypto';

import { REWARDS_QR_WINDOW_SECONDS } from '@ventea/shared';

/**
 * QR del mostrador (TASK-048), reglas puras. El panel muestra un QR que cambia cada
 * `REWARDS_QR_WINDOW_SECONDS`: el token es `VQ1.<ventana>.<firma>`, con la firma HMAC-SHA256 de
 * la marca y la ventana. Una foto del QR compartida por chat deja de valer en un par de minutos,
 * y el QR de una marca no sirve en otra.
 */

const PREFIX = 'VQ1';
const WINDOW_MS = REWARDS_QR_WINDOW_SECONDS * 1000;
/** Bytes de la firma (128 bits): suficiente contra adivinanza y deja un QR chico. */
const SIGNATURE_BYTES = 16;
/** Ventanas viejas que se aceptan: la que el panel acaba de cambiar sigue en la cámara. */
const GRACE_WINDOWS = 1;

export type QrTokenCheck = 'ok' | 'invalid' | 'expired';

export function qrWindow(now: Date): number {
  return Math.floor(now.getTime() / WINDOW_MS);
}

/** Cuándo vence la ventana actual (el panel pide el QR siguiente a esa hora). */
export function qrWindowEnd(window: number): Date {
  return new Date((window + 1) * WINDOW_MS);
}

function signature(secret: Buffer, tenantId: string, window: number): Buffer {
  return createHmac('sha256', secret)
    .update(`${tenantId}:${window}`)
    .digest()
    .subarray(0, SIGNATURE_BYTES);
}

export function signQrToken(secret: Buffer, tenantId: string, window: number): string {
  return `${PREFIX}.${window}.${signature(secret, tenantId, window).toString('base64url')}`;
}

/**
 * `invalid`: no es un QR de esta marca (otro formato, firma de otra marca, ventana futura).
 * `expired`: QR legítimo pero viejo (una foto, o la pantalla congelada).
 */
export function verifyQrToken(
  secret: Buffer,
  tenantId: string,
  token: string,
  now: Date,
): QrTokenCheck {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX || !/^\d{1,15}$/.test(parts[1]!)) {
    return 'invalid';
  }
  const window = Number(parts[1]);
  const given = Buffer.from(parts[2]!, 'base64url');
  const expected = signature(secret, tenantId, window);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return 'invalid';

  const current = qrWindow(now);
  if (window > current) return 'invalid';
  return current - window > GRACE_WINDOWS ? 'expired' : 'ok';
}

/** Clave de firma de los QR, derivada del secreto de la instalación (no se guarda aparte). */
export function qrSigningKey(installationSecret: string): Buffer {
  return createHmac('sha256', installationSecret).update('ventea:rewards-qr:v1').digest();
}

/**
 * Día calendario de `now` en la zona horaria de la marca, como fecha UTC a medianoche (columna
 * `DATE`). Zona inválida en la base → UTC, para no dejar al cliente sin sus puntos.
 */
export function localDay(now: Date, timeZone: string): Date {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
  } catch {
    return new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  }
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day')));
}
