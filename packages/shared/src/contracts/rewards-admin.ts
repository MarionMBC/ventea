import { z } from 'zod';

import {
  REWARD_CATALOG_KIND,
  REWARD_LEDGER_REASON,
  REWARDS_CONFIG_SOURCE,
} from '../domain/enums.js';
import { REWARDS_QR_MAX_POINTS, rewardProgramSchema } from './rewards.js';

/**
 * Programa de puntos desde el panel (TASK-023, `/api/staff/rewards/*`, solo el dueño):
 * reglas del programa, catálogo de recompensas, clientes con su saldo y ajustes auditados.
 */

/** Topes: un dato fuera de rango es un error de tipeo, no una regla de negocio. */
export const REWARDS_MAX_POINTS = 10_000_000;
export const REWARDS_MAX_CENTS = 100_000_000;
export const REWARD_ADJUSTMENT_MAX = 1_000_000;

/** Puntos por unidad de moneda: hasta 2 decimales (0.5 = un punto cada 2 unidades). */
const pointsPerUnitSchema = z
  .number()
  .min(0)
  .max(1000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'Hasta 2 decimales');

/**
 * `PUT /api/staff/rewards/program`: reemplaza las reglas completas. `qrScanPoints` (TASK-048) es
 * opcional: un panel anterior no lo manda y se conserva el valor guardado. Con Square conectado
 * (`configSource: 'square'`, TASK-052) se ignora entero: todo el programa lo manda Square.
 */
export const updateRewardProgramSchema = z.strictObject({
  isEnabled: z.boolean(),
  pointsPerCurrencyUnit: pointsPerUnitSchema,
  redemptionValueCents: z.number().int().min(0).max(REWARDS_MAX_CENTS),
  minPointsToRedeem: z.number().int().min(0).max(REWARDS_MAX_POINTS),
  signupBonusPoints: z.number().int().min(0).max(REWARDS_MAX_POINTS),
  qrScanPoints: z.number().int().min(0).max(REWARDS_QR_MAX_POINTS).optional(),
});

// ─── Catálogo ────────────────────────────────────────────────────────────────

const rewardBase = {
  name: z.string().trim().min(1, 'Nombre requerido').max(60),
  pointsCost: z.number().int().min(1).max(REWARDS_MAX_POINTS),
  isActive: z.boolean().default(true),
};

/** Alta o edición (PUT, cuerpo completo) de una recompensa: un producto o un descuento fijo. */
export const rewardCatalogInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...rewardBase,
    kind: z.literal('item'),
    menuItemId: z.string().uuid(),
  }),
  z.strictObject({
    ...rewardBase,
    kind: z.literal('discount'),
    discountCents: z.number().int().min(1).max(REWARDS_MAX_CENTS),
  }),
]);

/** Recompensa como la ve la app (`GET /api/tenant`, solo activas). */
export const publicRewardSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  pointsCost: z.number().int().positive(),
  kind: z.enum(REWARD_CATALOG_KIND),
  menuItemId: z.string().uuid().nullable(),
  discountCents: z.number().int().positive().nullable(),
});

/** Recompensa en el panel: además, si está activa y el nombre del producto (si sigue existiendo). */
export const rewardCatalogItemSchema = publicRewardSchema.extend({
  isActive: z.boolean(),
  /** Null si el producto se borró (la recompensa queda pero ya no se puede canjear). */
  menuItemName: z.string().nullable(),
});

export const staffRewardsSchema = z.object({
  currency: z.string().length(3),
  program: rewardProgramSchema,
  /**
   * TASK-048/052: `square` = Square está conectado para la marca y TODO el programa (activo,
   * registro, puntos por $1, QR, valor del punto y mínimo de canje) lo manda el ítem
   * `squareItemName` del catálogo de Square: el panel lo muestra en solo lectura. `squareItemName`
   * viene solo con `square`. Con default: una API anterior no lo manda.
   */
  configSource: z.enum(REWARDS_CONFIG_SOURCE).default('panel'),
  squareItemName: z.string().nullable().default(null),
  /**
   * TASK-052, transición: con `square`, el sync todavía nunca vio el ítem `squareItemName` y el
   * programa conserva la configuración que tenía (vigente, pero sin edición en el panel).
   */
  squareItemPending: z.boolean().default(false),
  /** Último sync de Square aplicado en la réplica que responde (en memoria), solo con `square`. */
  squareLastSyncAt: z.coerce.date().nullable().default(null),
  catalog: z.array(rewardCatalogItemSchema),
});

/**
 * `GET /api/staff/rewards/qr` (TASK-048, cualquier staff del local): el QR vigente del mostrador.
 * Con el programa apagado o sin puntos por QR, `enabled: false` y sin token; `squareItemName`
 * dice el ítem de Square donde se fijan los puntos del QR cuando los manda Square
 * (`configSource: 'square'`), si no `null`.
 */
export const rewardQrSchema = z.discriminatedUnion('enabled', [
  z.object({
    enabled: z.literal(true),
    token: z.string(),
    points: z.number().int().positive(),
    /** Cuándo deja de valer este QR para generar el siguiente (el reclamo acepta 1 ventana más). */
    expiresAt: z.coerce.date(),
    /**
     * Milisegundos que le quedan a este QR según el reloj del servidor: el panel programa el
     * siguiente con esto y no con su propio reloj (una tablet atrasada pediría tarde).
     */
    expiresInMs: z.number().int().nonnegative(),
    windowSeconds: z.number().int().positive(),
  }),
  z.object({
    enabled: z.literal(false),
    squareItemName: z.string().nullable().default(null),
  }),
]);

// ─── Clientes y libro ────────────────────────────────────────────────────────

export const REWARD_CUSTOMERS_PAGE_SIZE = 20;

export const rewardCustomersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const rewardCustomerSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  balance: z.number().int(),
  lifetimeEarned: z.number().int().nonnegative(),
  lastActivityAt: z.coerce.date().nullable(),
});

export const rewardCustomersPageSchema = z.object({
  items: z.array(rewardCustomerSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});

/** Asiento del libro con su auditoría: quién lo hizo y por qué (solo panel). */
export const staffLedgerEntrySchema = z.object({
  id: z.string().uuid(),
  points: z.number().int(),
  reason: z.enum(REWARD_LEDGER_REASON),
  orderCode: z.string().nullable(),
  rewardName: z.string().nullable(),
  /** Motivo escrito por el staff (ajustes). */
  staffNote: z.string().nullable(),
  /** Null en asientos automáticos o si la persona ya no existe. */
  staffName: z.string().nullable(),
  createdAt: z.coerce.date(),
});

export const rewardCustomerDetailSchema = z.object({
  customer: rewardCustomerSchema,
  entries: z.array(staffLedgerEntrySchema),
});

/** Ajuste manual: suma o resta puntos con un motivo que queda en el libro. */
export const rewardAdjustmentSchema = z.strictObject({
  points: z
    .number()
    .int()
    .min(-REWARD_ADJUSTMENT_MAX)
    .max(REWARD_ADJUSTMENT_MAX)
    .refine((value) => value !== 0, 'El ajuste no puede ser 0'),
  reason: z.string().trim().min(3, 'Motivo requerido').max(200),
});

/** Canje en el local de una recompensa del catálogo. */
export const rewardRedemptionSchema = z.strictObject({
  rewardId: z.string().uuid(),
});

export type UpdateRewardProgramInput = z.infer<typeof updateRewardProgramSchema>;
export type RewardCatalogInput = z.infer<typeof rewardCatalogInputSchema>;
export type PublicReward = z.infer<typeof publicRewardSchema>;
export type RewardCatalogItem = z.infer<typeof rewardCatalogItemSchema>;
export type StaffRewards = z.infer<typeof staffRewardsSchema>;
export type RewardQr = z.infer<typeof rewardQrSchema>;
export type RewardCustomersQuery = z.infer<typeof rewardCustomersQuerySchema>;
export type RewardCustomer = z.infer<typeof rewardCustomerSchema>;
export type RewardCustomersPage = z.infer<typeof rewardCustomersPageSchema>;
export type StaffLedgerEntry = z.infer<typeof staffLedgerEntrySchema>;
export type RewardCustomerDetail = z.infer<typeof rewardCustomerDetailSchema>;
export type RewardAdjustmentInput = z.infer<typeof rewardAdjustmentSchema>;
export type RewardRedemptionInput = z.infer<typeof rewardRedemptionSchema>;
