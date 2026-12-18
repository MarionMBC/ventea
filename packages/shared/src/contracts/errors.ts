import { z } from 'zod';

import { PLAN_CODE } from '../domain/enums.js';

/**
 * Cuerpo de error de la API: `{statusCode, message, error}` y, en algunos casos, un `code`
 * estable que los clientes traducen en vez de mostrar `message` (que está en español).
 */

/** Recurso que topa un límite del plan contratado. */
export const PLAN_LIMIT_RESOURCE = ['locations', 'branded_app', 'staff', 'reports'] as const;
export type PlanLimitResource = (typeof PLAN_LIMIT_RESOURCE)[number];

/**
 * Detalle de un `code: 'plan_limit'`: qué recurso, con qué plan (código para traducir y nombre
 * visible; `null` si la marca no tiene plan) y el tope (`null` = el plan no lo incluye en
 * absoluto, p. ej. app propia).
 */
export const planLimitSchema = z.object({
  resource: z.enum(PLAN_LIMIT_RESOURCE),
  plan: z.enum(PLAN_CODE).nullable(),
  planName: z.string().nullable(),
  max: z.number().int().nonnegative().nullable(),
});

/**
 * `plan_limit` (con `limit`) y los del cobro online (TASK-038, docs/square-integration.md):
 * - `MENU_CHANGED` (409): el precio de Square no coincide; no quedó pedido, recargar el menú y
 *   reintentar con otra Idempotency-Key.
 * - `PAYMENT_PROVIDER_UNAVAILABLE` (502): Square no respondió; no quedó pedido.
 * - `ORDER_ALREADY_PAID` (409): se pidió cancelar un pedido que Square ya cobró.
 * - `SQUARE_MANAGED_MENU`: alta de ítem o categoría con el menú administrado en Square (TASK-037).
 * - QR del mostrador (TASK-048, `POST /api/rewards/qr/claim`): `QR_INVALID` (400, no es un QR
 *   de la marca), `QR_EXPIRED` (400, QR viejo: escanear el de la pantalla), `QR_DISABLED` (409,
 *   la marca no da puntos por QR), `QR_ALREADY_CLAIMED_TODAY` (409, uno por día),
 *   `QR_GUEST_NOT_ALLOWED` (403, un invitado de TASK-047 no acumula puntos: crear cuenta).
 * - `ACCOUNT_EXISTS` (409): checkout como invitado con el email de una cuenta (TASK-047); la app
 *   ofrece iniciar sesión.
 * - `SOCIAL_LOGIN_UNAVAILABLE` (404): Google/Apple no está configurado para la marca (TASK-050).
 * - `SOCIAL_TOKEN_INVALID` (401): el ID token del proveedor no pasó la verificación.
 * - `SOCIAL_EMAIL_UNVERIFIED` (400): el proveedor no dio un email verificado y no hay cuenta vinculada.
 * - `SOCIAL_ACCOUNT_EXISTS` (409): el email es de una cuenta que no se puede vincular sola (tiene
 *   contraseña y email sin verificar, o el proveedor no garantiza ese dominio); entrar con la contraseña.
 * - `SOCIAL_ACCOUNT_OTHER_PROVIDER` (409): lo mismo, pero la cuenta no tiene contraseña (se creó con
 *   otro proveedor); entrar con ese proveedor.
 */
export const API_ERROR_CODE = [
  'plan_limit',
  'MENU_CHANGED',
  'PAYMENT_PROVIDER_UNAVAILABLE',
  'ORDER_ALREADY_PAID',
  'SQUARE_MANAGED_MENU',
  'QR_INVALID',
  'QR_EXPIRED',
  'QR_DISABLED',
  'QR_ALREADY_CLAIMED_TODAY',
  'QR_GUEST_NOT_ALLOWED',
  'ACCOUNT_EXISTS',
  'SOCIAL_LOGIN_UNAVAILABLE',
  'SOCIAL_TOKEN_INVALID',
  'SOCIAL_EMAIL_UNVERIFIED',
  'SOCIAL_ACCOUNT_EXISTS',
  'SOCIAL_ACCOUNT_OTHER_PROVIDER',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODE)[number];

export const apiErrorBodySchema = z.object({
  statusCode: z.number().int(),
  message: z.union([z.string(), z.array(z.string())]),
  error: z.string(),
  code: z.enum(API_ERROR_CODE).optional(),
  limit: planLimitSchema.optional(),
});

export type PlanLimit = z.infer<typeof planLimitSchema>;
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;
