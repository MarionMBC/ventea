import { z } from 'zod';
import { REWARD_LEDGER_REASON } from '../domain/enums.js';

/**
 * Los puntos se llevan como libro contable (append-only), no como un contador editable:
 * el saldo es la suma de los asientos. Así toda variación tiene causa auditable y
 * un ajuste manual no borra la historia.
 */
export const rewardLedgerEntrySchema = z.object({
  id: z.string().uuid(),
  points: z.number().int(), // positivo acredita, negativo debita
  reason: z.enum(REWARD_LEDGER_REASON),
  orderId: z.string().uuid().nullable(),
  note: z.string().nullable(),
  createdAt: z.coerce.date(),
});

export const rewardBalanceSchema = z.object({
  customerId: z.string().uuid(),
  balance: z.number().int().nonnegative(),
  lifetimeEarned: z.number().int().nonnegative(),
});

/** Reglas de puntos por tenant: cada marca define su propio programa. */
export const rewardProgramSchema = z.object({
  isEnabled: z.boolean(),
  pointsPerCurrencyUnit: z.number().nonnegative(), // puntos por unidad monetaria gastada
  redemptionValueCents: z.number().int().nonnegative(), // cuánto vale 1 punto al canjear
  minPointsToRedeem: z.number().int().nonnegative(),
  signupBonusPoints: z.number().int().nonnegative(),
  /**
   * Puntos por escanear el QR del mostrador, una vez por día (TASK-048). 0 = apagado. Con default:
   * una API anterior (o un menú importado viejo) no lo manda.
   */
  qrScanPoints: z.number().int().nonnegative().default(0),
});

/**
 * Programa por defecto de un tenant nuevo, en unidades menores para que valga en
 * cualquier moneda: 1 punto por unidad monetaria gastada, 1 punto = 1 centavo al
 * canjear (1 % de vuelta), canje desde 100 puntos y 50 de bono de registro (50
 * centavos: no alcanza para comer gratis creando cuentas).
 */
export const DEFAULT_REWARD_PROGRAM = {
  isEnabled: true,
  pointsPerCurrencyUnit: 1,
  redemptionValueCents: 1,
  minPointsToRedeem: 100,
  signupBonusPoints: 50,
  qrScanPoints: 0,
} as const satisfies RewardProgram;

export type RewardLedgerEntry = z.infer<typeof rewardLedgerEntrySchema>;
export type RewardBalance = z.infer<typeof rewardBalanceSchema>;
export type RewardProgram = z.infer<typeof rewardProgramSchema>;

// ─── QR del mostrador (TASK-048) ──────────────────────────────────────────────

/**
 * Segundos que vale cada QR del mostrador por defecto (la API lo cambia con
 * `REWARDS_QR_WINDOW_SECONDS`): el panel lo renueva solo. Corto: una foto del QR deja de valer
 * enseguida (el reclamo acepta además la ventana anterior).
 */
export const REWARDS_QR_WINDOW_SECONDS = 30;
/** Tope de puntos por escanear el QR (una vez por día): más es un error de tipeo. */
export const REWARDS_QR_MAX_POINTS = 1_000_000;
/** Tope del token: lo que no entra es basura, no un QR de Ventea. */
export const REWARDS_QR_TOKEN_MAX = 512;

/** `POST /api/rewards/qr/claim`: el texto leído del QR. */
export const rewardQrClaimSchema = z.strictObject({
  token: z.string().trim().min(1).max(REWARDS_QR_TOKEN_MAX),
});

/** Respuesta del reclamo: puntos acreditados y saldo nuevo. */
export const rewardQrClaimResultSchema = z.object({
  points: z.number().int().positive(),
  balance: z.number().int().nonnegative(),
});

export type RewardQrClaimInput = z.infer<typeof rewardQrClaimSchema>;
export type RewardQrClaimResult = z.infer<typeof rewardQrClaimResultSchema>;
