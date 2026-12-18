import { REWARDS_MAX_POINTS, REWARDS_QR_MAX_POINTS } from '@ventea/shared';

import type { PrismaDb } from '@/prisma/prisma.client';

import { presentAt, priceAt, type CatalogObject, type SquareItem } from './square-catalog';

/**
 * Parámetros de puntos editados en Square (TASK-048, TASK-052). Carolina no tiene Square Loyalty y
 * Square no tiene bono de registro ni «QR que da N puntos»: el dueño crea en su catálogo un ítem de
 * configuración (por defecto «App Rewards») cuyas variaciones dicen los parámetros con su PRECIO:
 *
 * - «Sign up» → $50.00 = 50 puntos de bono de registro.
 * - «Per $1» → $1.50 = 1.5 puntos por cada $1 gastado.
 * - «QR scan» → $25.00 = 25 puntos por escanear el QR del mostrador (una vez por día).
 * - «Point value» → $0.01 = cada punto vale $0.01 al pagar con puntos (tope $1.00).
 * - «Min redeem» → $100.00 = hace falta canjear al menos 100 puntos.
 *
 * Con Square conectado, Square es la ÚNICA fuente (TASK-052) desde que el sync ve el ítem por
 * primera vez: el programa está activo si y solo si el ítem existe, no está archivado y está en la
 * location. Una variación que falta CONSERVA el valor actual del programa (para poner un valor en
 * 0 el dueño usa precio $0; si no hay fila todavía, una variación ausente vale 0). Mientras el
 * ítem nunca se vio (`configSource = panel`), el sync no toca el programa (transición). El saldo
 * sigue en Ventea y el ítem no entra al menú. Quien edita el catálogo de Square fija los puntos:
 * el sync deja en el log cada cambio.
 */
export interface SquareRewardsConfig {
  itemId: string;
  signupBonusPoints?: number;
  pointsPerCurrencyUnit?: number;
  qrScanPoints?: number;
  redemptionValueCents?: number;
  minPointsToRedeem?: number;
  /**
   * Variaciones que están pero con un valor que no sirve (precio variable o sin precio, negativo,
   * fuera de tope): el sync deja el valor que ya tenía y lo avisa en el log. Campo → motivo.
   */
  ignored?: Partial<Record<RewardsField, string>>;
}

export type RewardsField =
  | 'signupBonusPoints'
  | 'pointsPerCurrencyUnit'
  | 'qrScanPoints'
  | 'redemptionValueCents'
  | 'minPointsToRedeem';

export const REWARDS_FIELDS: readonly RewardsField[] = [
  'signupBonusPoints',
  'pointsPerCurrencyUnit',
  'qrScanPoints',
  'redemptionValueCents',
  'minPointsToRedeem',
];

/** Topes (los mismos que acepta el panel). */
const MAX_POINTS_PER_UNIT = 1000;
const MAX_POINTS: Record<'signupBonusPoints' | 'qrScanPoints', number> = {
  signupBonusPoints: REWARDS_MAX_POINTS,
  qrScanPoints: REWARDS_QR_MAX_POINTS,
};
/**
 * Tope del valor del punto: $1.00 (100 centavos) se acepta; más que eso se toma por error de
 * tipeo y se ignora. No atrapa el error más probable, $1.00 en vez de $0.01: queda dentro del tope.
 */
const MAX_POINT_VALUE_CENTS = 100;

const normalize = (value: unknown): string =>
  typeof value === 'string'
    ? value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
    : '';

/** El ítem de configuración de puntos (nombre exacto, sin mayúsculas/acentos ni espacios extra). */
export function isRewardsItem(object: CatalogObject, itemName: string): boolean {
  if (object.type !== 'ITEM' || object.is_deleted) return false;
  const wanted = normalize(itemName);
  return wanted !== '' && normalize((object as SquareItem).item_data?.name) === wanted;
}

/** Qué parámetro dice cada variación, por su nombre (inglés o español). */
export function rewardsField(variationName: unknown): RewardsField | null {
  const name = normalize(variationName);
  if (/\bqr\b/.test(name)) return 'qrScanPoints';
  if (/\bmin\b|minimum|minimo/.test(name)) return 'minPointsToRedeem';
  if (
    /point value|value per point|redeem value|redemption value|valor (del |por )?punto/.test(name)
  ) {
    return 'redemptionValueCents';
  }
  if (/sign ?-?up|registr|welcome|bienvenida/.test(name)) return 'signupBonusPoints';
  if (/per ?\$|per dollar|por ?\$|por dolar|purchase|compra|spent|gast/.test(name)) {
    return 'pointsPerCurrencyUnit';
  }
  return null;
}

/** Precio en centavos → valor del parámetro, o el motivo por el que no sirve. */
function valueOf(field: RewardsField, cents: number): number | string {
  switch (field) {
    case 'pointsPerCurrencyUnit':
      return Math.min(cents / 100, MAX_POINTS_PER_UNIT);
    case 'redemptionValueCents':
      return cents <= MAX_POINT_VALUE_CENTS
        ? cents
        : `precio ${cents} centavos: el punto vale como mucho ${MAX_POINT_VALUE_CENTS}`;
    case 'minPointsToRedeem': {
      const points = Math.floor(cents / 100);
      return points <= REWARDS_MAX_POINTS
        ? points
        : `${points} puntos: el mínimo es como mucho ${REWARDS_MAX_POINTS}`;
    }
    default:
      return Math.min(Math.floor(cents / 100), MAX_POINTS[field]);
  }
}

/**
 * Lee el ítem de configuración del catálogo: el primero con ese nombre que no esté archivado y
 * esté presente en la location configurada (`SQUARE_LOCATION_ID`). `null` = no hay: con Square
 * conectado, el programa queda apagado. Precio de cada variación: el override de esa location si
 * tiene, si no el general. Variación ausente en la location = ausente (conserva el valor
 * actual; $0 es el modo de poner 0); de precio variable, sin precio, negativa o fuera de tope =
 * `ignored` (también conserva el valor). La primera variación válida de cada parámetro gana.
 */
export function readRewardsConfig(
  objects: CatalogObject[],
  itemName: string,
  locationId: string,
): SquareRewardsConfig | null {
  const item = objects.find(
    (object) =>
      isRewardsItem(object, itemName) &&
      !(object as SquareItem).item_data?.is_archived &&
      presentAt(object as SquareItem, locationId),
  ) as SquareItem | undefined;
  if (!item?.id) return null;

  const config: SquareRewardsConfig = { itemId: item.id };
  const ignored: Partial<Record<RewardsField, string>> = {};
  for (const variation of item.item_data?.variations ?? []) {
    const data = variation.item_variation_data;
    if (!presentAt(variation, locationId) || !data) continue;
    const field = rewardsField(data.name);
    if (!field || config[field] !== undefined) continue;
    const cents =
      data.pricing_type === 'VARIABLE_PRICING'
        ? undefined
        : priceAt(data.price_money, data.location_overrides, locationId);
    if (typeof cents !== 'number' || !Number.isInteger(cents) || cents < 0) {
      ignored[field] ??= 'sin precio fijo válido';
      continue;
    }
    const value = valueOf(field, cents);
    if (typeof value === 'string') ignored[field] ??= value;
    else config[field] = value;
  }
  for (const field of REWARDS_FIELDS) {
    if (config[field] !== undefined) delete ignored[field];
  }
  if (Object.keys(ignored).length > 0) config.ignored = ignored;
  return config;
}

/** Resultado de aplicar el ítem: `changes` = «campo antes→después» de lo que cambió (para el log). */
export interface AppliedRewardsConfig {
  /** El programa quedó activo. */
  enabled: boolean;
  updated: boolean;
  /**
   * El ítem nunca se vio para la marca (`configSource` sigue en `panel`): el programa no se tocó
   * y conserva la configuración que tenía (salvaguarda de transición, TASK-052).
   */
  pending: boolean;
  changes: string[];
}

/**
 * Lleva el ítem de Square al programa de puntos de la marca, dentro de la transacción del sync
 * (solo corre con Square conectado). Salvaguarda de transición: mientras el ítem nunca apareció
 * (`configSource` en `panel` o sin fila), sin ítem no se toca nada (`pending`). La primera vez que
 * aparece, `configSource` pasa a `square` y desde ahí Square es la única fuente: sin ítem el
 * programa se apaga (los valores quedan, no vuelve a mandar el panel); con ítem se activa y cada
 * parámetro toma el precio de su variación, o conserva el valor actual si la variación falta o no
 * sirve (`ignored`); en una fila nueva no hay valor que conservar: 0. Idempotente: sin cambios no
 * escribe.
 */
export async function applyRewardsConfig(
  db: PrismaDb,
  tenantId: string,
  config: SquareRewardsConfig | null,
): Promise<AppliedRewardsConfig> {
  const current = await db.rewardProgram.findFirst({
    where: { tenantId },
    select: {
      isEnabled: true,
      configSource: true,
      signupBonusPoints: true,
      pointsPerCurrencyUnit: true,
      qrScanPoints: true,
      redemptionValueCents: true,
      minPointsToRedeem: true,
    },
  });

  if (!config && current?.configSource !== 'square') {
    return { enabled: current?.isEnabled ?? false, updated: false, pending: true, changes: [] };
  }

  const values: Partial<Record<RewardsField, number>> = {};
  if (config) {
    for (const field of REWARDS_FIELDS) {
      const value = config[field];
      if (value !== undefined) values[field] = value;
      else if (!current) values[field] = 0;
    }
  }
  const data = { configSource: 'square' as const, isEnabled: config !== null, ...values };
  const changes = (Object.keys(data) as (keyof typeof data)[])
    .filter((key) => current?.[key] !== data[key])
    .map((key) => `${key} ${current ? String(current[key]) : '—'}→${String(data[key])}`);
  if (!current) {
    await db.rewardProgram.create({ data: { tenantId, ...data } });
    return { enabled: data.isEnabled, updated: true, pending: false, changes };
  }
  if (changes.length > 0) await db.rewardProgram.update({ where: { tenantId }, data });
  return { enabled: data.isEnabled, updated: changes.length > 0, pending: false, changes };
}
