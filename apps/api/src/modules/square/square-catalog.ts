import type { SquareSyncErrorCode } from '@ventea/shared';

/**
 * Catálogo de Square → menú de Ventea (TASK-037, TASK-040). Funciones PURAS: el servicio de
 * sync lee Square y aplica el resultado; acá no hay base ni red.
 *
 * Reglas portadas de la web de Carolina (`carolina-hot-chicken-web/functions/src/menu.ts`,
 * main d2556d5, en producción): todo lo vendible en la location (presente, no archivado, no
 * oculto online, con alguna variación de precio fijo); categorías con `displayCategories`
 * (primero las del menú `SQUARE_MENU_NAME`, después el resto fusionadas por nombre, "More"
 * para lo que no tiene categoría, nunca las de cocina); duplicados una sola vez; precio y
 * agotado de modificadores por `location_overrides`; URLs de imagen solo de hosts de Square.
 * A diferencia de la web: cada ítem va en UNA categoría (la primera en ese orden), las
 * elecciones obligatorias con precio o de más de una opción también se importan (la app
 * soporta `minSelect`/`maxSelect`) y el picante es un grupo más del ítem.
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
    channels?: string[];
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
/** Categoría de los ítems sin categoría en Square (la "More" de Square si existe). */
export const MORE_CATEGORY = { squareId: 'MORE', name: 'More' } as const;
/** Toda lista cuyo nombre empieza así es de picante (Heat Level, Heat Level Choice…). */
const HEAT_LIST_PREFIX = 'heat level';
const isHeatList = (list: SquareModifierList): boolean =>
  text(list.modifier_list_data?.name, NAME_MAX).toLowerCase().startsWith(HEAT_LIST_PREFIX);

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

/**
 * Nombre para detectar duplicados: sin mayúsculas, acentos latinos, espacios ni signos ("Cole
 * Slaw" = "Coleslaw", "Café" = "Cafe"). Conserva letras y dígitos de cualquier alfabeto (y sus
 * marcas no latinas): dos nombres no latinos distintos no se fusionan. Si no queda ninguna letra ni
 * dígito (solo signos o emoji), el nombre completo en minúsculas.
 */
export function dedupeName(name: string): string {
  const key = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  return /[\p{L}\p{N}]/u.test(key) ? key : name.trim().toLowerCase();
}

const nonNegative = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;

/**
 * Mínimo y máximo de una lista. Explícitos de Square (override del ítem > lista; -1 = sin
 * definir; máximo 0 = sin definir) mandan. Sin mínimo explícito, una lista de picante
 * ("Heat Level…") es elección obligatoria de UNA aunque sea MULTIPLE, y un mínimo explícito 0 sube a 1
 * (la web siempre lo exige); el resto sigue la heurística de la
 * web, que cuadra con el catálogo real (ningún mínimo cargado): lista de selección única con
 * todas sus opciones a $0 = elección obligatoria de UNA (picante, salsa, empanizado, refresco
 * del combo); con precio, o de selección múltiple = extras opcionales (1 si SINGLE, todas si
 * MULTIPLE).
 */
export function selectionRange(
  list: SquareModifierList,
  optionCount: number,
  allFree: boolean,
  info?: SquareModifierListInfo,
): { min: number; max: number } {
  const data = list.modifier_list_data;
  const multiple = data?.selection_type === 'MULTIPLE';
  const heat = isHeatList(list);
  const explicitMin =
    nonNegative(info?.min_selected_modifiers) ?? nonNegative(data?.min_selected_modifiers);
  const positive = (value: number | undefined) =>
    value !== undefined && value > 0 ? value : undefined;
  const explicitMax =
    positive(nonNegative(info?.max_selected_modifiers)) ??
    positive(nonNegative(data?.max_selected_modifiers));
  // Picante (como `heatRequired` de la web): siempre obligatorio, sea cual sea `selection_type`;
  // un mínimo explícito 0 sube a 1 y, sin máximo explícito, se elige el mínimo (UNO por defecto).
  // $0 de selección única = elección obligatoria; $0 de selección múltiple = extras opcionales.
  const choice = explicitMin === undefined && (heat || (allFree && !multiple));
  let min = heat ? Math.max(1, explicitMin ?? 1) : (explicitMin ?? (choice ? 1 : 0));
  // Picante de selección única: nunca más de UNO (un mínimo explícito mayor no se puede cumplir).
  let max =
    heat && !multiple ? 1 : (explicitMax ?? (heat ? min : choice || !multiple ? 1 : optionCount));
  max = Math.max(1, Math.min(max, optionCount));
  min = Math.min(min, max);
  return { min, max };
}

interface DisplayCategory {
  /**
   * Id de Square de la categoría ya vinculada en Ventea con ese nombre; si no hay, el de la
   * primera con ese nombre (o `MORE`).
   */
  squareId: string;
  name: string;
  key: string;
}

/**
 * Categorías del menú de Ventea, como las pestañas de la web: primero las hijas del menú raíz
 * (MENU_CATEGORY) elegido, en su orden; después el resto (comunes y de otros menús) en el orden
 * de Square, fusionadas por nombre sin mayúsculas ("Drinks" común y "Drinks" del otro menú son
 * una sola). Nunca las de cocina (KITCHEN_CATEGORY) ni los menús raíz. `keyOf`: categoría de
 * Square → categoría de Ventea; `srcRank`: orden de la categoría de origen. `linked`: ids de
 * categorías ya vinculadas en Ventea, para que una fusionada conserve su id aunque Square
 * reordene.
 */
function displayCategories(
  categories: SquareCategory[],
  root: SquareCategory,
  linked: ReadonlySet<string>,
): {
  list: DisplayCategory[];
  keyOf: Map<string, string>;
  srcRank: Map<string, number>;
  chosen: Set<string>;
} {
  const parentOf = (c: SquareCategory) => c.category_data?.parent_category?.id;
  const kind = (c: SquareCategory) => c.category_data?.category_type ?? 'REGULAR_CATEGORY';
  const isRoot = (c: SquareCategory) => kind(c) === 'MENU_CATEGORY' && !parentOf(c);
  const chosenCategories = categories
    .filter((c) => parentOf(c) === root.id)
    .sort(
      (a, b) =>
        ordinalOf(a.category_data?.parent_category?.ordinal) -
        ordinalOf(b.category_data?.parent_category?.ordinal),
    );
  const chosen = new Set(chosenCategories.map((c) => c.id!));
  const others = categories.filter(
    (c) => !chosen.has(c.id!) && kind(c) !== 'KITCHEN_CATEGORY' && !isRoot(c),
  );
  const list: DisplayCategory[] = [];
  const keyOf = new Map<string, string>();
  const srcRank = new Map<string, number>();
  [...chosenCategories, ...others].forEach((c, index) => {
    const name = text(c.category_data?.name, NAME_MAX);
    const key = name.toLowerCase();
    const existing = list.find((d) => d.key === key);
    if (!existing) list.push({ squareId: c.id!, name, key });
    else if (linked.has(c.id!) && !linked.has(existing.squareId)) existing.squareId = c.id!;
    keyOf.set(c.id!, key);
    srcRank.set(c.id!, index);
  });
  return { list, keyOf, srcRank, chosen };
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
 * Normaliza el catálogo para la location. Con `onlyMenu` entran solo los ítems de las secciones
 * del menú elegido (sin categorías comunes, de otros menús ni "More"). Lo que no está acá (ausente en la location,
 * archivado, oculto online, sin variaciones de precio fijo, duplicado) desaparece del menú de
 * Ventea (soft delete). Lo que está pero no se vende ahora (agotado, no disponible online)
 * queda `isAvailable=false`.
 */
export function normalizeCatalog(
  objects: CatalogObject[],
  locationId: string,
  menuName: string,
  linkedCategoryIds: ReadonlySet<string> = new Set(),
  onlyMenu = false,
): NormalizedMenu {
  const live = objects.filter((o) => typeof o.id === 'string' && presentAt(o, locationId));
  const images = new Map<string, string>();
  for (const o of live) {
    if (o.type !== 'IMAGE') continue;
    const url = safeImageUrl((o as SquareImage).image_data?.url);
    if (url) images.set(o.id!, url);
  }
  const lists = new Map<string, SquareModifierList>();
  for (const o of live) {
    if (o.type === 'MODIFIER_LIST') lists.set(o.id!, o as SquareModifierList);
  }
  const allCategories = live.filter(
    (o): o is SquareCategory =>
      o.type === 'CATEGORY' && !!text((o as SquareCategory).category_data?.name, NAME_MAX),
  );
  const wanted = menuName.trim().toLowerCase();
  const root = allCategories.find(
    (c) =>
      c.category_data?.category_type === 'MENU_CATEGORY' &&
      !c.category_data.parent_category?.id &&
      text(c.category_data.name, NAME_MAX).toLowerCase() === wanted,
  );
  if (!root) {
    throw new SquareCatalogError(
      `No existe el menú "${menuName}" en Square. Menús: ${menuNames(objects).join(', ') || '(ninguno)'}`,
      'SQUARE_MENU_NOT_FOUND',
      { menu: menuName },
    );
  }
  const display = displayCategories(allCategories, root, linkedCategoryIds);

  const groups = new Map<string, NormalizedGroup>();
  interface Candidate {
    item: NormalizedItem;
    /** Categorías de Square del ítem que entran al menú (solo las del menú elegido si tiene). */
    refs: { id: string; ordinal: number }[];
    inChosen: boolean;
    prices: number[];
  }
  const candidates: Candidate[] = [];

  for (const o of live) {
    if (o.type !== 'ITEM') continue;
    const square = o as SquareItem;
    const data = square.item_data;
    const name = text(data?.name, NAME_MAX);
    if (!data || !name || data.is_archived || data.ecom_visibility === 'HIDDEN') continue;

    const variations = (data.variations ?? [])
      .flatMap((v) => {
        const vd = v.item_variation_data;
        const priceCents = priceAt(vd?.price_money, vd?.location_overrides, locationId);
        return typeof v.id === 'string' &&
          presentAt(v, locationId) &&
          vd?.sellable !== false &&
          vd?.pricing_type !== 'VARIABLE_PRICING' &&
          Number.isInteger(priceCents) &&
          priceCents! > 0
          ? [{ v, vd, priceCents: priceCents! }]
          : [];
      })
      // Sin ordinal = 0, como la web.
      .sort((a, b) => (a.vd?.ordinal ?? 0) - (b.vd?.ordinal ?? 0))
      .map(({ v, vd, priceCents }) => ({
        id: v.id!,
        name: text(vd?.name, OPTION_NAME_MAX) || 'Regular',
        priceCents,
        available: !soldOutAt(vd?.location_overrides, locationId),
      }));
    if (variations.length === 0) continue;

    // Base = la más barata (estable aunque se agote): los demás tamaños suman la diferencia.
    const cheapest = variations.reduce((min, v) => (v.priceCents < min.priceCents ? v : min));
    const groupIds: string[] = [];
    let blocked = false;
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
      const listName = text(list.modifier_list_data?.name, NAME_MAX);
      const heat = isHeatList(list);
      const named = (list.modifier_list_data?.modifiers ?? []).filter(
        (m) =>
          typeof m.id === 'string' && !m.is_deleted && text(m.modifier_data?.name, OPTION_NAME_MAX),
      );
      const modifiers = named
        .filter((m) => presentAt(m, locationId))
        .sort((a, b) => ordinalOf(a.modifier_data?.ordinal) - ordinalOf(b.modifier_data?.ordinal));
      const soldOut = (m: SquareModifier) =>
        soldOutAt(m.modifier_data?.location_overrides, locationId);
      // Picante agotado en la location: no se ofrece (como la web); el resto queda no disponible.
      const offered = heat ? modifiers.filter((m) => !soldOut(m)) : modifiers;
      const priceOf = (m: SquareModifier) =>
        priceAt(m.modifier_data?.price_money, m.modifier_data?.location_overrides, locationId) ?? 0;
      // Mínimo exigido sobre todas las opciones de la location (que se agote una no vuelve
      // opcional una elección); si ninguna está en la location, sobre las de la lista: una
      // obligatoria sin opciones acá sigue siendo obligatoria. Lista vacía = nada que exigir.
      const pool = modifiers.length > 0 ? modifiers : named;
      const allFree = pool.every((m) => !priceOf(m));
      // Sin recortar por cantidad de opciones: un mínimo de 3 con 2 opciones no se puede cumplir.
      const required = pool.length > 0 ? selectionRange(list, Infinity, allFree, info).min : 0;
      // Elección obligatoria sin suficientes opciones disponibles (picante incluido, aunque su
      // mínimo explícito supere los niveles libres): el ítem no se puede pedir.
      if (modifiers.filter((m) => !soldOut(m)).length < required) blocked = true;
      if (offered.length === 0) continue;
      const own = selectionRange(list, offered.length, allFree, info);
      const base = selectionRange(list, offered.length, allFree);
      const groupId =
        own.min === base.min && own.max === base.max
          ? list.id!
          : `${list.id!}@${own.min}-${own.max}`;
      if (!groups.has(groupId)) {
        groups.set(groupId, {
          squareId: groupId,
          name: listName || 'Options',
          minSelect: own.min,
          maxSelect: own.max,
          options: offered.map((m, index) => ({
            squareId: m.id!,
            name: text(m.modifier_data?.name, OPTION_NAME_MAX),
            priceDeltaCents: priceOf(m),
            isAvailable: !soldOut(m),
            sortOrder: index,
          })),
        });
      }
      if (!groupIds.includes(groupId)) groupIds.push(groupId);
    }

    const allRefs = data.categories?.length
      ? data.categories
      : data.category_id
        ? [{ id: data.category_id }]
        : [];
    const refs = allRefs
      .filter((c): c is { id: string; ordinal?: number } => !!c.id && display.keyOf.has(c.id))
      .map((c) => ({ id: c.id, ordinal: ordinalOf(c.ordinal) }));
    const inChosen = refs.some((c) => display.chosen.has(c.id));
    // `SQUARE_MENU_ONLY`: lo que no está en una sección del menú elegido no entra.
    if (onlyMenu && !inChosen) continue;
    candidates.push({
      item: {
        squareItemId: square.id!,
        squareVariationId: cheapest.id,
        categorySquareId: '',
        name,
        description: text(data.description_plaintext ?? data.description, DESCRIPTION_MAX) || null,
        imageUrl: (data.image_ids ?? []).map((id) => images.get(id)).find(Boolean) ?? null,
        basePriceCents: cheapest.priceCents,
        isAvailable:
          !blocked && data.available_online !== false && variations.some((v) => v.available),
        sortOrder: 0,
        groupIds,
      },
      // En el menú elegido → solo ahí; si no, en la primera de las suyas.
      refs: inChosen ? refs.filter((c) => display.chosen.has(c.id)) : refs,
      inChosen,
      prices: variations.map((v) => v.priceCents),
    });
  }

  // Duplicados de Square ("Bottled Water" ×3, "Cole Slaw"/"Coleslaw"): mismo nombre sin
  // mayúsculas/espacios/signos + mismos precios. Queda el del menú elegido; si no, el que tiene
  // categoría; a igualdad, el que tiene algo disponible; si no, el primero.
  const dupKey = (c: Candidate) =>
    `${dedupeName(c.item.name)}|${[...c.prices].sort((a, b) => a - b).join(',')}`;
  const rank = (c: Candidate) =>
    (c.inChosen ? 0 : c.refs.length ? 2 : 4) + (c.item.isAvailable ? 0 : 1);
  const best = new Map<string, Candidate>();
  for (const c of candidates) {
    const current = best.get(dupKey(c));
    if (!current || rank(c) < rank(current)) best.set(dupKey(c), c);
  }
  const kept = candidates.filter((c) => best.get(dupKey(c)) === c);

  // Sin categoría → "More" (la de Square si existe, si no una propia de Ventea).
  const more = display.list.find((d) => d.key === MORE_CATEGORY.name.toLowerCase()) ?? {
    ...MORE_CATEGORY,
    key: MORE_CATEGORY.squareId,
  };
  const listed = display.list.includes(more) ? display.list : [...display.list, more];
  const members = new Map<
    string,
    { item: NormalizedItem; src: number; ordinal: number; seq: number }[]
  >();
  kept.forEach((c, seq) => {
    // Una sola categoría en Ventea: la primera en el orden del menú.
    const ref = [...c.refs].sort(
      (a, b) => display.srcRank.get(a.id)! - display.srcRank.get(b.id)!,
    )[0];
    const key = ref ? display.keyOf.get(ref.id)! : more.key;
    const entry = ref
      ? { item: c.item, src: display.srcRank.get(ref.id)!, ordinal: ref.ordinal, seq }
      : { item: c.item, src: 0, ordinal: 0, seq };
    members.set(key, [...(members.get(key) ?? []), entry]);
  });
  const categories: NormalizedCategory[] = [];
  for (const category of listed) {
    const inCategory = members.get(category.key);
    if (!inCategory?.length) continue;
    inCategory
      .sort((a, b) => a.src - b.src || a.ordinal - b.ordinal || a.seq - b.seq)
      .forEach((member, index) => {
        member.item.categorySquareId = category.squareId;
        member.item.sortOrder = index;
      });
    categories.push({
      squareId: category.squareId,
      name: category.name,
      sortOrder: categories.length,
    });
  }
  const items = kept.map((c) => c.item);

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
