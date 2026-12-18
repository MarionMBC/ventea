import { REWARDS_MAX_POINTS, REWARDS_QR_MAX_POINTS } from '@ventea/shared';

import type { PrismaDb } from '@/prisma/prisma.client';

import { presentAt, priceAt, type CatalogObject, type SquareItem } from './square-catalog';

/**
 * Parámetros de puntos editados en Square (TASK-048). Carolina no tiene Square Loyalty y Square no
 * tiene bono de registro ni «QR que da N puntos»: el dueño crea en su catálogo un ítem de
 * configuración (por defecto «App Rewards») cuyas variaciones dicen los puntos con su PRECIO:
 *
 * - «Sign up» → $50.00 = 50 puntos de bono de registro.
 * - «Per $1» → $1.50 = 1.5 puntos por cada $1 gastado.
 * - «QR scan» → $25.00 = 25 puntos por escanear el QR del mostrador (una vez por día).
 *
 * El saldo sigue en Ventea. El ítem no entra al menú. Una variación que falta no cambia ese valor.
 * Quien edita el catálogo de Square fija los puntos: el sync deja en el log cada cambio.
 */
export interface SquareRewardsConfig {
  itemId: string;
  signupBonusPoints?: number;
  pointsPerCurrencyUnit?: number;
  qrScanPoints?: number;
}

/** Topes (los mismos que acepta el panel). */
const MAX_POINTS_PER_UNIT = 1000;
const MAX_POINTS: Record<Exclude<Field, 'pointsPerCurrencyUnit'>, number> = {
  signupBonusPoints: REWARDS_MAX_POINTS,
  qrScanPoints: REWARDS_QR_MAX_POINTS,
};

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

type Field = 'signupBonusPoints' | 'pointsPerCurrencyUnit' | 'qrScanPoints';

/** Qué parámetro dice cada variación, por su nombre (inglés o español). */
export function rewardsField(variationName: unknown): Field | null {
  const name = normalize(variationName);
  if (/\bqr\b/.test(name)) return 'qrScanPoints';
  if (/sign ?-?up|registr|welcome|bienvenida/.test(name)) return 'signupBonusPoints';
  if (/per ?\$|per dollar|por ?\$|por dolar|purchase|compra|spent|gast/.test(name)) {
    return 'pointsPerCurrencyUnit';
  }
  return null;
}

/**
 * Lee el ítem de configuración del catálogo: el primero con ese nombre que no esté archivado y
 * esté presente en la location configurada (`SQUARE_LOCATION_ID`). `null` = no hay: los puntos
 * vuelven a editarse en el panel. Precio de cada variación: el override de esa location si
 * tiene, si no el general. Precio variable, sin precio o variación ausente en la location = esa
 * variación se ignora.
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
  for (const variation of item.item_data?.variations ?? []) {
    const data = variation.item_variation_data;
    if (!presentAt(variation, locationId) || !data || data.pricing_type === 'VARIABLE_PRICING') {
      continue;
    }
    const field = rewardsField(data.name);
    const cents = priceAt(data.price_money, data.location_overrides, locationId);
    if (!field || field in config || typeof cents !== 'number' || !Number.isInteger(cents)) {
      continue;
    }
    if (cents < 0) continue;
    if (field === 'pointsPerCurrencyUnit') {
      config.pointsPerCurrencyUnit = Math.min(cents / 100, MAX_POINTS_PER_UNIT);
    } else {
      config[field] = Math.min(Math.floor(cents / 100), MAX_POINTS[field]);
    }
  }
  return config;
}

/** Resultado de aplicar el ítem: `changes` = «campo antes→después» de lo que cambió (para el log). */
export interface AppliedRewardsConfig {
  source: 'panel' | 'square';
  updated: boolean;
  changes: string[];
}

/**
 * Lleva los parámetros de Square al programa de puntos de la marca, dentro de la transacción del
 * sync. Sin ítem: si antes mandaba Square, vuelve a mandar el panel (con los últimos valores).
 * Idempotente: sin cambios no escribe.
 */
export async function applyRewardsConfig(
  db: PrismaDb,
  tenantId: string,
  config: SquareRewardsConfig | null,
): Promise<AppliedRewardsConfig> {
  const current = await db.rewardProgram.findFirst({
    where: { tenantId },
    select: {
      configSource: true,
      signupBonusPoints: true,
      pointsPerCurrencyUnit: true,
      qrScanPoints: true,
    },
  });
  if (!config) {
    if (current?.configSource !== 'square') return { source: 'panel', updated: false, changes: [] };
    await db.rewardProgram.update({ where: { tenantId }, data: { configSource: 'panel' } });
    return { source: 'panel', updated: true, changes: ['configSource square→panel'] };
  }

  const { itemId: _itemId, ...values } = config;
  const data = { configSource: 'square' as const, ...values };
  const changes = (Object.keys(data) as (keyof typeof data)[])
    .filter((key) => current?.[key] !== data[key])
    .map((key) => `${key} ${current ? String(current[key]) : '—'}→${String(data[key])}`);
  if (!current) {
    // Programa nuevo apagado: el dueño lo activa en el panel cuando quiera.
    await db.rewardProgram.create({ data: { tenantId, ...data } });
    return { source: 'square', updated: true, changes };
  }
  if (changes.length > 0) await db.rewardProgram.update({ where: { tenantId }, data });
  return { source: 'square', updated: changes.length > 0, changes };
}
