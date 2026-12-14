import type { SquareSyncErrorCode } from '@ventea/shared';

/**
 * Catálogo de Square → menú de Ventea (TASK-037). Funciones PURAS: el servicio de sync lee
 * Square y aplica el resultado; acá no hay base ni red.
 *
 * Reglas portadas de la web de Carolina (`carolina-hot-chicken-web/functions/src/menu.ts`,
 * probada en producción): solo las categorías hijas del menú raíz (MENU_CATEGORY)
 * `SQUARE_MENU_NAME`, presencia por location, archivados fuera, variaciones sin precio fijo
 * fuera, URLs de imagen solo de hosts de Square. A diferencia de la web, las elecciones
 * obligatorias (salsa, empanizado de Wings) SÍ se importan: la app soporta `minSelect`.
 */

/* ─── Objetos del Catalog API (solo los campos que se usan) ─────────────────────────── */

interface Presence {
  is_deleted?: boolean;
  present_at_all_locations?: boolean;
  present_at_location_ids?: string[];
  absent_at_location_ids?: string[];
}

interface Money {
  amount?: number;
  currency?: string;
}

interface LocationOverride {
  location_id?: string;
  sold_out?: boolean;
  /** Precio propio de la location (variaciones y modificadores): manda sobre `price_money`. */
  price_money?: Money;
}

export interface SquareVariation extends Presence {
  id?: string;
  item_variation_data?: {
    name?: string;
    ordinal?: number;
    pricing_type?: string;
    price_money?: Money;
    sellable?: boolean;
    location_overrides?: LocationOverride[];
  };
}

export interface SquareModifierListInfo {
  modifier_list_id?: string;
  /** Orden de la lista dentro del ítem. */
  ordinal?: number;
  enabled?: boolean;
  hidden_from_customer?: boolean;
  min_selected_modifiers?: number;
  max_selected_modifiers?: number;
}

export interface SquareItem extends Presence {
  type: 'ITEM';
  id?: string;
  item_data?: {
    name?: string;
    description?: string;
    description_plaintext?: string;
    is_archived?: boolean;
    available_online?: boolean;
    ecom_visibility?: string;
    image_ids?: string[];
    categories?: { id?: string; ordinal?: number }[];
    category_id?: string;
    modifier_list_info?: SquareModifierListInfo[];
    variations?: SquareVariation[];
  };
}

export interface SquareCategory extends Presence {
  type: 'CATEGORY';
  id?: string;
  category_data?: {
    name?: string;
    category_type?: string;
    parent_category?: { id?: string; ordinal?: number };
  };
}

export interface SquareModifier extends Presence {
  id?: string;
  modifier_data?: {
    name?: string;
    ordinal?: number;
    price_money?: Money;
    location_overrides?: LocationOverride[];
  };
}

export interface SquareModifierList extends Presence {
  type: 'MODIFIER_LIST';
  id?: string;
  modifier_list_data?: {
    name?: string;
    selection_type?: string;
    min_selected_modifiers?: number;
    max_selected_modifiers?: number;
    modifiers?: SquareModifier[];
  };
}

export interface SquareImage extends Presence {
  type: 'IMAGE';
  id?: string;
  image_data?: { url?: string };
}

export type CatalogObject =
  | SquareItem
  | SquareCategory
  | SquareModifierList
  | SquareImage
  | (Presence & { type: string; id?: string });

export interface SquareLocation {
  id?: string;
  name?: string;
  business_name?: string;
  currency?: string;
  phone_number?: string;
  status?: string;
  address?: {
    address_line_1?: string;
    address_line_2?: string;
    locality?: string;
    administrative_district_level_1?: string;
    postal_code?: string;
  };
  coordinates?: { latitude?: number; longitude?: number };
  business_hours?: {
    periods?: { day_of_week?: string; start_local_time?: string; end_local_time?: string }[];
  };
}

/* ─── Resultado normalizado ─────────────────────────────────────────────────────────── */

export interface NormalizedOption {
  /** Id del modificador, o de la variación en un grupo de tamaños. */
  squareId: string;
  name: string;
  priceDeltaCents: number;
  isAvailable: boolean;
  sortOrder: number;
}

export interface NormalizedGroup {
  /** `<listId>`, `<listId>@<min>-<max>` o `<itemId>:size`. */
  squareId: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: NormalizedOption[];
}

export interface NormalizedItem {
  squareItemId: string;
  /** Variación por defecto (la más barata): la que se cobra si no hay grupo de tamaños. */
  squareVariationId: string;
  categorySquareId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePriceCents: number;
  isAvailable: boolean;
  sortOrder: number;
  /** Grupos del ítem en orden (`NormalizedGroup.squareId`). */
  groupIds: string[];
}

export interface NormalizedCategory {
  squareId: string;
  name: string;
  sortOrder: number;
}

export interface NormalizedMenu {
  /** Nombre del menú raíz elegido (null = el catálogo no tiene menús). */
  menuName: string | null;
  categories: NormalizedCategory[];
  items: NormalizedItem[];
  groups: NormalizedGroup[];
}

export interface NormalizedLocation {
  squareLocationId: string;
  name: string;
  address: string;
  /** null si Square no tiene coordenadas: no se pisa la ubicación cargada en Ventea. */
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  openingHours: { day: number; opens: string; closes: string }[] | null;
  currency: string | null;
}

/** Grupo de tamaños: las variaciones de un ítem (más de una). */
export const SIZE_GROUP_NAME = 'Size';

const NAME_MAX = 120;
const OPTION_NAME_MAX = 80;
const DESCRIPTION_MAX = 500;

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const ordinalOf = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;

/** El objeto existe y se vende en la location (presencia de Square). */
export function presentAt(object: Presence, locationId: string): boolean {
  if (object.is_deleted) return false;
  return object.present_at_all_locations !== false
    ? !(object.absent_at_location_ids ?? []).includes(locationId)
    : (object.present_at_location_ids ?? []).includes(locationId);
}

const soldOutAt = (overrides: LocationOverride[] | undefined, locationId: string): boolean =>
  (overrides ?? []).some((o) => o.location_id === locationId && o.sold_out === true);

/** Precio en la location: el override de la location si tiene monto, si no el general. */
export function priceAt(
  base: Money | undefined,
  overrides: LocationOverride[] | undefined,
  locationId: string,
): number | undefined {
  const override = (overrides ?? []).find(
    (o) => o.location_id === locationId && Number.isInteger(o.price_money?.amount),
  );
  return override?.price_money?.amount ?? base?.amount;
}

/**
 * Solo imágenes https servidas por Square (CDN o buckets de Square en S3): una URL del catálogo
 * nunca hace que la API descargue de otro sitio. Misma regla que la web.
 */
const IMG_HOST =
  /^(?:[a-z0-9-]+\.)*(?:squarecdn\.com|squareup\.com|squareupsandbox\.com)$|^(?:items-images|square-catalog)-(?:production|sandbox|staging)\.s3(?:[.-](?!s3\.)[a-z0-9-]+)?\.amazonaws\.com$/;

export function safeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      IMG_HOST.test(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

const nonNegative = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;

/**
 * Mínimo y máximo de una lista. Explícitos de Square (override del ítem > lista; -1 = sin
 * definir) mandan. Sin mínimo explícito rige la heurística de la web, que cuadra con el
 * catálogo real (ningún mínimo cargado): lista con todas sus opciones a $0 = elección
 * obligatoria de UNA (picante, salsa, empanizado, refresco del combo); con precio = extra
 * opcional (1 si SINGLE, todas si MULTIPLE).
 */
export function selectionRange(
  list: SquareModifierList,
  optionCount: number,
  allFree: boolean,
  info?: SquareModifierListInfo,
): { min: number; max: number } {
  const data = list.modifier_list_data;
  const explicitMin =
    nonNegative(info?.min_selected_modifiers) ?? nonNegative(data?.min_selected_modifiers);
  const explicitMax =
    nonNegative(info?.max_selected_modifiers) ?? nonNegative(data?.max_selected_modifiers);
  const choice = explicitMin === undefined && allFree;
  let min = explicitMin ?? (choice ? 1 : 0);
  let max =
    explicitMax !== undefined && explicitMax > 0
      ? explicitMax
      : choice || data?.selection_type !== 'MULTIPLE'
        ? 1
        : optionCount;
  max = Math.max(1, Math.min(max, optionCount));
  min = Math.min(min, max);
  return { min, max };
}

/** Categorías hijas del menú raíz elegido, en el orden del menú. */
function menuCategories(
  categories: SquareCategory[],
  menuName: string,
): { root: SquareCategory | null; children: SquareCategory[] } {
  const parentOf = (c: SquareCategory) => c.category_data?.parent_category?.id;
  const kind = (c: SquareCategory) => c.category_data?.category_type ?? 'REGULAR_CATEGORY';
  const roots = categories.filter((c) => kind(c) === 'MENU_CATEGORY' && !parentOf(c));
  const wanted = menuName.trim().toLowerCase();
  const root = roots.find((r) => text(r.category_data?.name, NAME_MAX).toLowerCase() === wanted);
  if (!root) return { root: null, children: [] };
  const children = categories
    .filter((c) => parentOf(c) === root.id)
    .sort(
      (a, b) =>
        ordinalOf(a.category_data?.parent_category?.ordinal) -
        ordinalOf(b.category_data?.parent_category?.ordinal),
    );
  return { root, children };
}

/** Nombres de los menús raíz: para avisar si `SQUARE_MENU_NAME` no coincide con ninguno. */
export function menuNames(objects: CatalogObject[]): string[] {
  return objects
    .filter(
      (o): o is SquareCategory =>
        o.type === 'CATEGORY' &&
        (o as SquareCategory).category_data?.category_type === 'MENU_CATEGORY' &&
        !(o as SquareCategory).category_data?.parent_category?.id,
    )
    .map((c) => text(c.category_data?.name, NAME_MAX));
}

/**
 * Error de datos de Square que impide sincronizar (menú inexistente, moneda distinta, freno de
 * vaciado…). `message` va al log y al 409 del endpoint; `code` + `params`, al aviso del panel.
 */
export class SquareCatalogError extends Error {
  constructor(
    message: string,
    readonly code: SquareSyncErrorCode = 'SYNC_FAILED',
    readonly params: Record<string, string | number> = {},
  ) {
    super(message);
  }
}

/**
 * Normaliza el catálogo para la location. Lo que no está acá (fuera del menú, archivado, sin
 * variaciones con precio) desaparece del menú de Ventea (soft delete). Lo que está pero no se
 * vende ahora (ausente en la location, agotado, oculto online) queda `isAvailable=false`.
 */
export function normalizeCatalog(
  objects: CatalogObject[],
  locationId: string,
  menuName: string,
): NormalizedMenu {
  const withId = objects.filter((o) => typeof o.id === 'string' && !o.is_deleted);
  const images = new Map<string, string>();
  for (const o of withId) {
    if (o.type !== 'IMAGE') continue;
    const url = safeImageUrl((o as SquareImage).image_data?.url);
    if (url) images.set(o.id!, url);
  }
  const lists = new Map<string, SquareModifierList>();
  for (const o of withId) {
    if (o.type === 'MODIFIER_LIST' && presentAt(o, locationId)) {
      lists.set(o.id!, o as SquareModifierList);
    }
  }
  const allCategories = withId.filter(
    (o): o is SquareCategory =>
      o.type === 'CATEGORY' && !!text((o as SquareCategory).category_data?.name, NAME_MAX),
  );
  const { root, children } = menuCategories(allCategories, menuName);
  if (!root) {
    throw new SquareCatalogError(
      `No existe el menú "${menuName}" en Square. Menús: ${menuNames(objects).join(', ') || '(ninguno)'}`,
      'SQUARE_MENU_NOT_FOUND',
      { menu: menuName },
    );
  }
  const categories: NormalizedCategory[] = children
    .filter((c) => presentAt(c, locationId))
    .map((c, index) => ({
      squareId: c.id!,
      name: text(c.category_data?.name, NAME_MAX),
      sortOrder: index,
    }));
  const categoryOrder = new Map(categories.map((c) => [c.squareId, c.sortOrder]));

  const groups = new Map<string, NormalizedGroup>();
  const members = new Map<string, { item: NormalizedItem; ordinal: number; seq: number }[]>();
  const items: NormalizedItem[] = [];

  for (const o of withId) {
    if (o.type !== 'ITEM') continue;
    const square = o as SquareItem;
    const data = square.item_data;
    const name = text(data?.name, NAME_MAX);
    if (!data || !name || data.is_archived) continue;

    // Una sola categoría en Ventea: la primera (en el orden del menú) de las del ítem.
    const refs = data.categories?.length
      ? data.categories
      : data.category_id
        ? [{ id: data.category_id }]
        : [];
    const ref = refs
      .filter((c) => c.id && categoryOrder.has(c.id))
      .sort((a, b) => categoryOrder.get(a.id!)! - categoryOrder.get(b.id!)!)[0];
    if (!ref?.id) continue;

    const variations = (data.variations ?? [])
      .flatMap((v) => {
        const vd = v.item_variation_data;
        const priceCents = priceAt(vd?.price_money, vd?.location_overrides, locationId);
        return typeof v.id === 'string' &&
          !v.is_deleted &&
          vd?.sellable !== false &&
          vd?.pricing_type !== 'VARIABLE_PRICING' &&
          Number.isInteger(priceCents) &&
          priceCents! > 0
          ? [{ v, vd, priceCents: priceCents! }]
          : [];
      })
      .sort((a, b) => ordinalOf(a.vd?.ordinal) - ordinalOf(b.vd?.ordinal))
      .map(({ v, vd, priceCents }) => ({
        id: v.id!,
        name: text(vd?.name, OPTION_NAME_MAX) || 'Regular',
        priceCents,
        available: presentAt(v, locationId) && !soldOutAt(vd?.location_overrides, locationId),
      }));
    if (variations.length === 0) continue;

    // Base = la más barata (estable aunque se agote): los demás tamaños suman la diferencia.
    const cheapest = variations.reduce((min, v) => (v.priceCents < min.priceCents ? v : min));
    const groupIds: string[] = [];
    if (variations.length > 1) {
      const sizeId = `${square.id!}:size`;
      groups.set(sizeId, {
        squareId: sizeId,
        name: SIZE_GROUP_NAME,
        minSelect: 1,
        maxSelect: 1,
        options: variations.map((v, index) => ({
          squareId: v.id,
          name: v.name,
          priceDeltaCents: v.priceCents - cheapest.priceCents,
          isAvailable: v.available,
          sortOrder: index,
        })),
      });
      groupIds.push(sizeId);
    }

    // Listas en el orden del ítem (ordinal de Square; sin ordinal, al final y en su orden).
    const listInfos = (data.modifier_list_info ?? [])
      .map((info, seq) => ({ info, seq }))
      .sort((a, b) => ordinalOf(a.info.ordinal) - ordinalOf(b.info.ordinal) || a.seq - b.seq)
      .map(({ info }) => info);
    for (const info of listInfos) {
      if (info.enabled === false || info.hidden_from_customer || !info.modifier_list_id) continue;
      const list = lists.get(info.modifier_list_id);
      if (!list) continue;
      const modifiers = (list.modifier_list_data?.modifiers ?? [])
        .filter(
          (m) =>
            typeof m.id === 'string' &&
            !m.is_deleted &&
            text(m.modifier_data?.name, OPTION_NAME_MAX),
        )
        .sort((a, b) => ordinalOf(a.modifier_data?.ordinal) - ordinalOf(b.modifier_data?.ordinal));
      if (modifiers.length === 0) continue;
      const priceOf = (m: SquareModifier) =>
        priceAt(m.modifier_data?.price_money, m.modifier_data?.location_overrides, locationId) ?? 0;
      const allFree = modifiers.every((m) => !priceOf(m));
      const own = selectionRange(list, modifiers.length, allFree, info);
      const base = selectionRange(list, modifiers.length, allFree);
      const groupId =
        own.min === base.min && own.max === base.max
          ? list.id!
          : `${list.id!}@${own.min}-${own.max}`;
      if (!groups.has(groupId)) {
        groups.set(groupId, {
          squareId: groupId,
          name: text(list.modifier_list_data?.name, NAME_MAX) || 'Options',
          minSelect: own.min,
          maxSelect: own.max,
          options: modifiers.map((m, index) => ({
            squareId: m.id!,
            name: text(m.modifier_data?.name, OPTION_NAME_MAX),
            priceDeltaCents: priceOf(m),
            isAvailable:
              presentAt(m, locationId) &&
              !soldOutAt(m.modifier_data?.location_overrides, locationId),
            sortOrder: index,
          })),
        });
      }
      if (!groupIds.includes(groupId)) groupIds.push(groupId);
    }

    const hiddenOnline = data.available_online === false || data.ecom_visibility === 'HIDDEN';
    const item: NormalizedItem = {
      squareItemId: square.id!,
      squareVariationId: cheapest.id,
      categorySquareId: ref.id,
      name,
      description: text(data.description_plaintext ?? data.description, DESCRIPTION_MAX) || null,
      imageUrl: (data.image_ids ?? []).map((id) => images.get(id)).find(Boolean) ?? null,
      basePriceCents: cheapest.priceCents,
      isAvailable:
        presentAt(square, locationId) && !hiddenOnline && variations.some((v) => v.available),
      sortOrder: 0,
      groupIds,
    };
    const list = members.get(ref.id) ?? [];
    list.push({ item, ordinal: ordinalOf(ref.ordinal), seq: items.length });
    members.set(ref.id, list);
    items.push(item);
  }

  for (const list of members.values()) {
    list
      .sort((a, b) => a.ordinal - b.ordinal || a.seq - b.seq)
      .forEach((member, index) => {
        member.item.sortOrder = index;
      });
  }

  // Solo los grupos que usa algún ítem (las listas sueltas no tienen dónde aparecer).
  const used = new Set(items.flatMap((i) => i.groupIds));
  return {
    menuName: text(root.category_data?.name, NAME_MAX),
    categories,
    items,
    groups: [...groups.values()].filter((g) => used.has(g.squareId)),
  };
}

const DAY_OF_WEEK: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

/** `HH:MM:SS` → `HH:MM`. */
const hhmm = (value: string | undefined): string | null =>
  value && /^\d{2}:\d{2}/.test(value) ? value.slice(0, 5) : null;

/** Location de Square → sucursal de Ventea (horario de `business_hours`). */
export function normalizeLocation(
  location: SquareLocation,
  locationId: string,
): NormalizedLocation {
  const address = location.address ?? {};
  const line = [
    [address.address_line_1, address.address_line_2].filter(Boolean).join(' '),
    address.locality,
    [address.administrative_district_level_1, address.postal_code].filter(Boolean).join(' '),
  ]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');
  const hours = (location.business_hours?.periods ?? []).flatMap((period) => {
    const day = DAY_OF_WEEK[period.day_of_week ?? ''];
    const opens = hhmm(period.start_local_time);
    const closes = hhmm(period.end_local_time);
    return day !== undefined && opens && closes ? [{ day, opens, closes }] : [];
  });
  hours.sort((a, b) => a.day - b.day || a.opens.localeCompare(b.opens));
  return {
    squareLocationId: locationId,
    name: text(location.name ?? location.business_name, NAME_MAX) || 'Square',
    address: line,
    latitude: location.coordinates?.latitude ?? null,
    longitude: location.coordinates?.longitude ?? null,
    phone: text(location.phone_number, 40) || null,
    openingHours: hours.length ? hours : null,
    currency: location.currency ?? null,
  };
}
