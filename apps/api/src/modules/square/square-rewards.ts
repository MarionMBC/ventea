import { REWARDS_MAX_POINTS } from '@ventea/shared';

import type { PrismaDb } from '@/prisma/prisma.client';

import type { CatalogObject, SquareItem } from './square-catalog';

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
 */
export interface SquareRewardsConfig {
  itemId: string;
  signupBonusPoints?: number;
  pointsPerCurrencyUnit?: number;
  qrScanPoints?: number;
}

/** Tope de puntos por $1 (el mismo que acepta el panel). */
const MAX_POINTS_PER_UNIT = 1000;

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
 * Lee el ítem de configuración del catálogo. `null` = no existe (o está archivado): los puntos
 * vuelven a editarse en el panel. Precio variable o sin precio = esa variación se ignora.
 */
export function readRewardsConfig(
  objects: CatalogObject[],
  itemName: string,
): SquareRewardsConfig | null {
  const item = objects.find((object) => isRewardsItem(object, itemName)) as SquareItem | undefined;
  if (!item?.id || item.item_data?.is_archived) return null;

  const config: SquareRewardsConfig = { itemId: item.id };
  for (const variation of item.item_data?.variations ?? []) {
    const data = variation.item_variation_data;
    if (variation.is_deleted || !data || data.pricing_type === 'VARIABLE_PRICING') continue;
    const field = rewardsField(data.name);
    const cents = data.price_money?.amount;
    if (!field || field in config || typeof cents !== 'number' || !Number.isInteger(cents)) {
      continue;
    }
    if (cents < 0) continue;
    if (field === 'pointsPerCurrencyUnit') {
      config.pointsPerCurrencyUnit = Math.min(cents / 100, MAX_POINTS_PER_UNIT);
    } else {
      config[field] = Math.min(Math.floor(cents / 100), REWARDS_MAX_POINTS);
    }
  }
  return config;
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
): Promise<{ source: 'panel' | 'square'; updated: boolean }> {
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
    if (current?.configSource !== 'square') return { source: 'panel', updated: false };
    await db.rewardProgram.update({ where: { tenantId }, data: { configSource: 'panel' } });
    return { source: 'panel', updated: true };
  }

  const { itemId: _itemId, ...values } = config;
  const data = { configSource: 'square' as const, ...values };
  if (!current) {
    // Programa nuevo apagado: el dueño lo activa en el panel cuando quiera.
    await db.rewardProgram.create({ data: { tenantId, ...data } });
    return { source: 'square', updated: true };
  }
  const changed = (Object.keys(data) as (keyof typeof data)[]).some(
    (key) => current[key] !== data[key],
  );
  if (changed) await db.rewardProgram.update({ where: { tenantId }, data });
  return { source: 'square', updated: changed };
}
