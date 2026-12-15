import { readFileSync } from 'node:fs';

import {
  dedupeName,
  menuNames,
  normalizeCatalog,
  normalizeLocation,
  safeImageUrl,
  SquareCatalogError,
  type CatalogObject,
  type NormalizedMenu,
  type SquareItem,
  type SquareLocation,
  type SquareModifierList,
  type SquareModifierListInfo,
} from '@/modules/square/square-catalog';
import { SquareSettings } from '@/modules/square/square.settings';

const LOC = 'L_CAROLINA';
const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/square-catalog-carolina.json', import.meta.url), 'utf8'),
) as { objects: CatalogObject[]; location: SquareLocation };

const objects = (): CatalogObject[] => structuredClone(fixture.objects);

function itemNamed(menu: NormalizedMenu, name: string) {
  const item = menu.items.find((i) => i.name === name);
  if (!item) throw new Error(`No está "${name}"`);
  return item;
}

function groupsOf(menu: NormalizedMenu, name: string) {
  return itemNamed(menu, name).groupIds.map((id) => menu.groups.find((g) => g.squareId === id)!);
}

function squareItem(list: CatalogObject[], name: string): SquareItem {
  const found = list.find((o) => o.type === 'ITEM' && (o as SquareItem).item_data?.name === name);
  if (!found) throw new Error(`No está "${name}" en el fixture`);
  return found as SquareItem;
}

describe('normalizeCatalog (catálogo real de Carolina)', () => {
  const menu = normalizeCatalog(objects(), LOC, 'Carolina Hot Chicken');

  it('categorías del menú elegido primero (las que tienen ítems), "More" al final', () => {
    expect(menu.menuName).toBe('Carolina Hot Chicken');
    expect(menu.categories.map((c) => c.name)).toEqual([
      'Carolina Meals',
      'Tenders',
      'Wings',
      'Sides',
      'Carolina Bites',
      'More',
    ]);
    expect(menu.categories.map((c) => c.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('sin precio fijo no entra; sin categoría o colgado de otro menú raíz → "More"', () => {
    const names = menu.items.map((i) => i.name);
    expect(names).not.toContain('Combo 1'); // sin precio
    expect(names).toEqual(
      expect.arrayContaining(['Carolina 1', 'Carolina 2', 'Tenders', 'Wings', 'Fries']),
    );
    const more = menu.categories.find((c) => c.name === 'More')!;
    expect(more.squareId).toBe('MORE');
    expect(
      menu.items.filter((i) => i.categorySquareId === more.squareId).map((i) => i.name),
    ).toEqual(['Inferno Mix Bowl', 'Fountain Small']);
  });

  it('mismo nombre normalizado y mismos precios → uno solo (gana el del menú elegido)', () => {
    const list = objects();
    const tenders = squareItem(list, 'Tenders');
    const twin = structuredClone(tenders);
    twin.id = 'ITEM_TENDERS_TWIN';
    twin.item_data!.name = ' tenders! ';
    twin.item_data!.categories = [];
    twin.item_data!.category_id = undefined;
    list.unshift(twin);
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(out.items.filter((i) => /tenders/i.test(i.name) && !/,/.test(i.name))).toEqual([
      expect.objectContaining({ squareItemId: tenders.id }),
    ]);
  });

  it('categoría de cocina nunca; categorías de igual nombre se fusionan', () => {
    const list = objects();
    const kitchen: CatalogObject = {
      type: 'CATEGORY',
      id: 'CAT_KITCHEN',
      category_data: { name: 'Fryer', category_type: 'KITCHEN_CATEGORY' },
    };
    const otherWings: CatalogObject = {
      type: 'CATEGORY',
      id: 'CAT_WINGS_REGULAR',
      category_data: { name: 'WINGS', category_type: 'REGULAR_CATEGORY' },
    };
    list.push(kitchen, otherWings);
    const fries = squareItem(list, 'Inferno Mix Bowl');
    fries.item_data!.categories = [{ id: 'CAT_KITCHEN' }, { id: 'CAT_WINGS_REGULAR' }];
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(out.categories.map((c) => c.name)).not.toContain('Fryer');
    const wings = out.categories.find((c) => c.name === 'Wings')!;
    expect(out.categories.filter((c) => c.name.toLowerCase() === 'wings')).toHaveLength(1);
    expect(itemNamed(out, 'Inferno Mix Bowl').categorySquareId).toBe(wings.squareId);
  });

  it('picante agotado en la location no se ofrece; otra opción agotada queda no disponible', () => {
    const list = objects();
    const heatId = groupsOf(menu, 'Wings').find((g) => g.name === 'Heat Level Choice')!.squareId;
    const heat = list.find((o) => o.id === heatId) as SquareModifierList;
    const hot = heat.modifier_list_data!.modifiers![0]!;
    hot.modifier_data!.location_overrides = [{ location_id: LOC, sold_out: true }];
    const sauceId = groupsOf(menu, 'Wings').find((g) => g.name === 'Wings sauce')!.squareId;
    const sauce = list.find((o) => o.id === sauceId) as SquareModifierList;
    const bbq = sauce.modifier_list_data!.modifiers![0]!;
    bbq.modifier_data!.location_overrides = [{ location_id: LOC, sold_out: true }];
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    const [, outHeat, outSauce] = groupsOf(out, 'Wings');
    expect(outHeat!.options.map((o) => o.squareId)).not.toContain(hot.id);
    expect(outHeat!.minSelect).toBe(1);
    expect(outSauce!.options.find((o) => o.squareId === bbq.id)!.isAvailable).toBe(false);
  });

  it('todo el picante agotado → ítem no disponible (no se vende sin picante)', () => {
    const list = objects();
    const heatId = groupsOf(menu, 'Wings').find((g) => g.name === 'Heat Level Choice')!.squareId;
    const heat = list.find((o) => o.id === heatId) as SquareModifierList;
    for (const m of heat.modifier_list_data!.modifiers!) {
      m.modifier_data!.location_overrides = [{ location_id: LOC, sold_out: true }];
    }
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(false);
    expect(itemNamed(out, 'Wings').squareItemId).toBe(itemNamed(menu, 'Wings').squareItemId);
  });

  it('elección obligatoria con todas sus opciones agotadas → ítem no disponible', () => {
    const list = objects();
    const breadingId = groupsOf(menu, 'Wings').find((g) => g.name === 'Breading')!.squareId;
    const breading = list.find((o) => o.id === breadingId) as SquareModifierList;
    for (const m of breading.modifier_list_data!.modifiers!) {
      m.modifier_data!.location_overrides = [{ location_id: LOC, sold_out: true }];
    }
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(false);
    expect(itemNamed(out, 'Tenders').isAvailable).toBe(true);
  });

  it('variación sin ordinal va primero (0, como la web)', () => {
    const list = objects();
    const tenders = squareItem(list, 'Tenders');
    const variations = tenders.item_data!.variations!;
    variations.forEach((v, index) => {
      v.item_variation_data!.ordinal = index + 1;
    });
    delete variations[2]!.item_variation_data!.ordinal;
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(groupsOf(out, 'Tenders')[0]!.options.map((o) => o.name)).toEqual([
      '8 Pieces',
      '3 Pieces',
      '5 Pieces',
    ]);
  });

  it('categorías fusionadas conservan el id ya vinculado en Ventea aunque Square reordene', () => {
    const list = objects();
    list.push({
      type: 'CATEGORY',
      id: 'CAT_WINGS_REGULAR',
      category_data: { name: 'Wings', category_type: 'REGULAR_CATEGORY' },
    } as CatalogObject);
    const chosenWings = menu.categories.find((c) => c.name === 'Wings')!.squareId;
    expect(normalizeCatalog(list, LOC, 'Carolina Hot Chicken').categories).toContainEqual(
      expect.objectContaining({ name: 'Wings', squareId: chosenWings }),
    );
    const linked = new Set(['CAT_WINGS_REGULAR']);
    expect(normalizeCatalog(list, LOC, 'Carolina Hot Chicken', linked).categories).toContainEqual(
      expect.objectContaining({ name: 'Wings', squareId: 'CAT_WINGS_REGULAR' }),
    );
    expect(
      itemNamed(normalizeCatalog(list, LOC, 'Carolina Hot Chicken', linked), 'Wings')
        .categorySquareId,
    ).toBe('CAT_WINGS_REGULAR');
  });

  it('lista $0 de selección múltiple = extras opcionales (no obligatoria)', () => {
    const list = objects();
    const sauceId = groupsOf(menu, 'Wings').find((g) => g.name === 'Wings sauce')!.squareId;
    const sauce = list.find((o) => o.id === sauceId) as SquareModifierList;
    sauce.modifier_list_data!.selection_type = 'MULTIPLE';
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    const outSauce = groupsOf(out, 'Wings').find((g) => g.name === 'Wings sauce')!;
    expect([outSauce.minSelect, outSauce.maxSelect]).toEqual([0, outSauce.options.length]);
  });

  it('CA3: Wings trae tamaños, picante, salsa y empanizado como elecciones obligatorias', () => {
    const groups = groupsOf(menu, 'Wings');
    expect(groups.map((g) => [g.name, g.minSelect, g.maxSelect])).toEqual([
      ['Size', 1, 1],
      ['Heat Level Choice', 1, 1],
      ['Wings sauce', 1, 1],
      ['Breading', 1, 1],
    ]);
    expect(groups[2]!.options.map((o) => o.name)).toContain('Lemon Pepper');
  });

  it('tamaños: base = la variación más barata, el resto suma la diferencia', () => {
    const tenders = itemNamed(menu, 'Tenders');
    const [size] = groupsOf(menu, 'Tenders');
    expect(tenders.basePriceCents).toBe(895);
    expect(size!.options.map((o) => [o.name, o.priceDeltaCents])).toEqual([
      ['3 Pieces', 0],
      ['5 Pieces', 350],
      ['8 Pieces', 1100],
    ]);
    expect(tenders.squareVariationId).toBe(size!.options[0]!.squareId);
  });

  it('extras con precio son opcionales; un ítem de una sola variación no lleva grupo de tamaños', () => {
    const groups = groupsOf(menu, 'Carolina 2');
    expect(groups.map((g) => [g.name, g.minSelect, g.maxSelect])).toEqual([
      ['Heat Level Choice', 1, 1],
      ['Meal Upgrades', 0, 1],
      ['Add-Ons', 0, 1],
    ]);
    expect(itemNamed(menu, 'Carolina 2').basePriceCents).toBe(1245);
  });

  it('una lista compartida es UN grupo (mismo id) entre ítems', () => {
    const a = groupsOf(menu, 'Carolina 2').find((g) => g.name === 'Meal Upgrades');
    const b = groupsOf(menu, 'Carolina 1').find((g) => g.name === 'Meal Upgrades');
    expect(a!.squareId).toBe(b!.squareId);
    expect(new Set(menu.groups.map((g) => g.squareId)).size).toBe(menu.groups.length);
  });

  it('lista deshabilitada en el ítem no entra (Carolina Trio)', () => {
    expect(groupsOf(menu, 'Carolina Trio').map((g) => g.name)).not.toContain('Heat Level');
  });

  it('agotado → no disponible; ausente en la location → fuera del menú', () => {
    const list = objects();
    const wings = squareItem(list, 'Wings');
    for (const variation of wings.item_data!.variations!) {
      variation.item_variation_data!.location_overrides = [{ location_id: LOC, sold_out: true }];
    }
    const tenders = squareItem(list, 'Tenders');
    tenders.item_data!.variations![1]!.item_variation_data!.location_overrides = [
      { location_id: LOC, sold_out: true },
    ];
    const fries = squareItem(list, 'Fries');
    fries.present_at_all_locations = false;
    fries.present_at_location_ids = ['OTRA'];
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(false);
    expect(itemNamed(out, 'Tenders').isAvailable).toBe(true);
    expect(groupsOf(out, 'Tenders')[0]!.options.map((o) => o.isAvailable)).toEqual([
      true,
      false,
      true,
    ]);
    expect(out.items.map((i) => i.name)).not.toContain('Fries');
  });

  it('min/max explícitos de Square mandan sobre la heurística (override del ítem → grupo propio)', () => {
    const list = objects();
    const carolina2 = squareItem(list, 'Carolina 2');
    const upgrades = carolina2.item_data!.modifier_list_info!.find((info) =>
      groupsOf(menu, 'Carolina 2').some(
        (g) => g.name === 'Meal Upgrades' && g.squareId === info.modifier_list_id,
      ),
    )!;
    upgrades.min_selected_modifiers = 1;
    upgrades.max_selected_modifiers = 2;
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    const own = groupsOf(out, 'Carolina 2').find((g) => g.name === 'Meal Upgrades')!;
    expect([own.minSelect, own.maxSelect, own.squareId]).toEqual([
      1,
      2,
      `${upgrades.modifier_list_id}@1-2`,
    ]);
    const shared = groupsOf(out, 'Carolina 1').find((g) => g.name === 'Meal Upgrades')!;
    expect([shared.minSelect, shared.maxSelect]).toEqual([0, 1]);
  });

  it('precio propio de la location (location_overrides.price_money) manda sobre el general', () => {
    const list = objects();
    const fries = squareItem(list, 'Fries');
    const variation = fries.item_data!.variations![0]!;
    variation.item_variation_data!.location_overrides = [
      { location_id: 'OTRA', price_money: { amount: 9999, currency: 'USD' } },
      { location_id: LOC, price_money: { amount: 777, currency: 'USD' } },
    ];
    const upgradesId = groupsOf(menu, 'Carolina 2').find(
      (g) => g.name === 'Meal Upgrades',
    )!.squareId;
    const upgrades = list.find((o) => o.id === upgradesId) as SquareModifierList;
    const modifier = upgrades.modifier_list_data!.modifiers![0]!;
    modifier.modifier_data!.location_overrides = [
      { location_id: LOC, price_money: { amount: 123, currency: 'USD' } },
    ];
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Fries').basePriceCents).toBe(777);
    const option = groupsOf(out, 'Carolina 2')
      .find((g) => g.name === 'Meal Upgrades')!
      .options.find((o) => o.squareId === modifier.id)!;
    expect(option.priceDeltaCents).toBe(123);
  });

  it('las listas de modificadores siguen el ordinal del ítem, no el orden del JSON', () => {
    const list = objects();
    const carolina2 = squareItem(list, 'Carolina 2');
    const infos = carolina2.item_data!.modifier_list_info!;
    const before = groupsOf(menu, 'Carolina 2').map((g) => g.name);
    // Se invierte el arreglo pero los ordinales conservan el orden original.
    infos.forEach((info, index) => {
      info.ordinal = index;
    });
    infos.reverse();
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(groupsOf(out, 'Carolina 2').map((g) => g.name)).toEqual(before);
  });

  it('menú inexistente → error que lista los menús de Square', () => {
    expect(() => normalizeCatalog(objects(), LOC, 'No existe')).toThrow(SquareCatalogError);
    expect(menuNames(objects())).toEqual(['Carolina Hot Chicken', 'CAROLINA NEW']);
  });
});

describe('normalizeLocation', () => {
  it('dirección, coordenadas y horario de business_hours', () => {
    const location = normalizeLocation(fixture.location, LOC);
    expect(location).toMatchObject({
      squareLocationId: LOC,
      name: 'CAROLINA HOT CHICKEN',
      address: '2800 Highway 17 S, North Myrtle Beach, SC 29582-5564',
      currency: 'USD',
      openingHours: [
        { day: 1, opens: '11:00', closes: '21:00' },
        { day: 6, opens: '11:00', closes: '22:00' },
      ],
    });
    expect(location.latitude).toBeCloseTo(33.8, 1);
  });

  it('sin coordenadas ni horario → null (no pisa lo cargado en Ventea)', () => {
    const location = normalizeLocation({ name: 'X' }, LOC);
    expect([location.latitude, location.openingHours]).toEqual([null, null]);
  });
});

describe('safeImageUrl', () => {
  it.each([
    ['https://items-images-production.s3.us-west-2.amazonaws.com/files/a/original.jpeg', true],
    ['https://square-catalog-sandbox.s3.amazonaws.com/files/a.png', true],
    ['https://images.squarecdn.com/a.png', true],
    ['http://images.squarecdn.com/a.png', false],
    ['https://evil.com/squarecdn.com.png', false],
    ['https://images.squarecdn.com:8443/a.png', false],
    ['https://user:pw@images.squarecdn.com/a.png', false],
    // Un solo segmento de región: nada de hosts S3 con etiquetas extra elegidas por terceros.
    ['https://items-images-production.s3-us-west-2.amazonaws.com/a.png', true],
    ['https://items-images-production.s3.evil.us-west-2.amazonaws.com/a.png', false],
    ['https://items-images-production.s3.a.b.amazonaws.com/a.png', false],
    // "s3" no cuenta como región (bucket ajeno con forma de host de S3).
    ['https://items-images-production.s3.s3.amazonaws.com/a.png', false],
    ['https://items-images-production.s3-s3.amazonaws.com/a.png', false],
  ])('%s → %s', (url, ok) => {
    expect(safeImageUrl(url) !== null).toBe(ok);
  });
});

describe('SquareSettings.appUrlScheme', () => {
  const settingsWith = (scheme: string) =>
    new SquareSettings({
      get: (key: string) => (key === 'APP_URL_SCHEME' ? scheme : undefined),
    } as never);

  it('bundle id en minúsculas; inválido → null', () => {
    expect(settingsWith('com.CarolinaHotChicken.App').appUrlScheme).toBe(
      'com.carolinahotchicken.app',
    );
    expect(settingsWith('').appUrlScheme).toBe('com.carolinahotchicken.app');
    expect(settingsWith('javascript:alert(1)//').appUrlScheme).toBeNull();
    expect(settingsWith('1app').appUrlScheme).toBeNull();
  });
});

describe('TASK-041: nits del sync (picante, obligatorias, duplicados)', () => {
  const menu = normalizeCatalog(objects(), LOC, 'Carolina Hot Chicken');
  const groupId = (item: string, group: string) =>
    groupsOf(menu, item).find((g) => g.name === group)!.squareId;
  const listOf = (list: CatalogObject[], id: string) =>
    list.find((o) => o.id === id) as SquareModifierList;
  const infoOf = (list: CatalogObject[], item: string, listId: string): SquareModifierListInfo =>
    squareItem(list, item).item_data!.modifier_list_info!.find(
      (i) => i.modifier_list_id === listId,
    )!;
  const soldOut = (m: { modifier_data?: { location_overrides?: unknown } }) => {
    m.modifier_data!.location_overrides = [{ location_id: LOC, sold_out: true }];
  };
  const absent = (m: {
    present_at_all_locations?: boolean;
    present_at_location_ids?: string[];
  }) => {
    m.present_at_all_locations = false;
    m.present_at_location_ids = ['OTRA_LOCATION'];
  };

  it('CA1: picante con mínimo explícito mayor que sus niveles libres → no disponible', () => {
    const list = objects();
    const heatId = groupId('Wings', 'Heat Level Choice');
    const heat = listOf(list, heatId);
    heat.modifier_list_data!.selection_type = 'MULTIPLE';
    const levels = heat.modifier_list_data!.modifiers!;
    expect(levels.length).toBeGreaterThan(2);
    levels.slice(0, levels.length - 1).forEach(soldOut);
    const info = infoOf(list, 'Wings', heatId);
    info.min_selected_modifiers = 2;
    info.max_selected_modifiers = 2;
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(false);
    // Con dos libres alcanza.
    const list2 = objects();
    listOf(list2, heatId).modifier_list_data!.selection_type = 'MULTIPLE';
    listOf(list2, heatId)
      .modifier_list_data!.modifiers!.slice(0, levels.length - 2)
      .forEach(soldOut);
    Object.assign(infoOf(list2, 'Wings', heatId), {
      min_selected_modifiers: 2,
      max_selected_modifiers: 2,
    });
    expect(
      itemNamed(normalizeCatalog(list2, LOC, 'Carolina Hot Chicken'), 'Wings').isAvailable,
    ).toBe(true);
  });

  it('CA1: mínimo explícito mayor que las opciones de la lista → no disponible', () => {
    const list = objects();
    const breadingId = groupId('Wings', 'Breading');
    const count = listOf(list, breadingId).modifier_list_data!.modifiers!.length;
    Object.assign(infoOf(list, 'Wings', breadingId), {
      min_selected_modifiers: count + 1,
      max_selected_modifiers: count + 1,
    });
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(false);
  });

  it('CA2: obligatoria con todas sus opciones fuera de la location → no disponible', () => {
    const list = objects();
    listOf(list, groupId('Wings', 'Breading')).modifier_list_data!.modifiers!.forEach(absent);
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(false);
    expect(groupsOf(out, 'Wings').map((g) => g.name)).not.toContain('Breading');
  });

  it('CA2: picante con todos los niveles fuera de la location → no disponible', () => {
    const list = objects();
    listOf(list, groupId('Wings', 'Heat Level Choice')).modifier_list_data!.modifiers!.forEach(
      absent,
    );
    expect(
      itemNamed(normalizeCatalog(list, LOC, 'Carolina Hot Chicken'), 'Wings').isAvailable,
    ).toBe(false);
  });

  it('CA2: opcional sin opciones en la location, o lista sin opciones, no bloquea', () => {
    const list = objects();
    const upgradesId = groupId('Carolina 2', 'Meal Upgrades');
    listOf(list, upgradesId).modifier_list_data!.modifiers!.forEach(absent);
    expect(
      itemNamed(normalizeCatalog(list, LOC, 'Carolina Hot Chicken'), 'Carolina 2').isAvailable,
    ).toBe(true);
    const list2 = objects();
    listOf(list2, groupId('Wings', 'Breading')).modifier_list_data!.modifiers = [];
    expect(
      itemNamed(normalizeCatalog(list2, LOC, 'Carolina Hot Chicken'), 'Wings').isAvailable,
    ).toBe(true);
  });

  it('CA3: picante con mínimo explícito 0 sigue obligatorio (1-1), como la web', () => {
    const list = objects();
    const heatId = groupId('Wings', 'Heat Level Choice');
    const info = infoOf(list, 'Wings', heatId);
    info.min_selected_modifiers = 0;
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    const heat = groupsOf(out, 'Wings').find((g) => g.name === 'Heat Level Choice')!;
    expect([heat.minSelect, heat.maxSelect]).toEqual([1, 1]);
    // Lo mismo con el mínimo 0 en la lista y selección múltiple.
    const list2 = objects();
    const data = listOf(list2, heatId).modifier_list_data!;
    data.min_selected_modifiers = 0;
    data.selection_type = 'MULTIPLE';
    const heat2 = groupsOf(normalizeCatalog(list2, LOC, 'Carolina Hot Chicken'), 'Wings').find(
      (g) => g.name === 'Heat Level Choice',
    )!;
    expect([heat2.minSelect, heat2.maxSelect]).toEqual([1, 1]);
  });

  it('CA3: picante de selección única con mínimo explícito 2 queda 1-1 (no se puede elegir más)', () => {
    const list = objects();
    const heatId = groupId('Wings', 'Heat Level Choice');
    Object.assign(infoOf(list, 'Wings', heatId), {
      min_selected_modifiers: 2,
      max_selected_modifiers: 2,
    });
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    const heat = groupsOf(out, 'Wings').find((g) => g.name === 'Heat Level Choice')!;
    expect([heat.minSelect, heat.maxSelect]).toEqual([1, 1]);
    expect(itemNamed(out, 'Wings').isAvailable).toBe(true);
  });

  it('CA2: lista con solo opciones borradas cuenta como sin opciones (no bloquea)', () => {
    const list = objects();
    for (const m of listOf(list, groupId('Wings', 'Breading')).modifier_list_data!.modifiers!) {
      m.is_deleted = true;
    }
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(itemNamed(out, 'Wings').isAvailable).toBe(true);
    expect(groupsOf(out, 'Wings').map((g) => g.name)).not.toContain('Breading');
  });

  it('CA6: dedupeName quita acentos latinos y signos, conserva letras no latinas', () => {
    expect(dedupeName('Cole Slaw')).toBe(dedupeName('Coleslaw'));
    expect(dedupeName('Café')).toBe(dedupeName('cafe'));
    expect(dedupeName('Jalapeño Poppers')).toBe('jalapenopoppers');
    expect(dedupeName('鸡翅')).toBe('鸡翅');
    expect(dedupeName('鸡翅')).not.toBe(dedupeName('薯条'));
    expect(dedupeName('Крылья')).not.toBe(dedupeName('Соус'));
    // Marcas no latinas distinguen: dakuten japonés, signos de vocal devanagari.
    expect(dedupeName('ガム')).not.toBe(dedupeName('カム'));
    expect(dedupeName('चाय')).not.toBe(dedupeName('चय'));
    expect(dedupeName(' ¡¿!! ')).toBe('¡¿!!');
    expect(dedupeName('!!')).not.toBe(dedupeName('??'));
    // Solo emoji (con selector de variación U+FE0F): nombre completo, no se fusionan.
    expect(dedupeName('❤️')).not.toBe(dedupeName('⭐️'));
  });

  it('CA6: dos ítems no latinos de mismos precios no se fusionan; con acento sí', () => {
    const list = objects();
    const fries = squareItem(list, 'Fries');
    const twin = structuredClone(fries);
    twin.id = 'TWIN_FRIES';
    for (const v of twin.item_data!.variations ?? []) v.id = `TWIN_${v.id}`;
    fries.item_data!.name = '薯条';
    twin.item_data!.name = '鸡翅';
    list.push(twin);
    const out = normalizeCatalog(list, LOC, 'Carolina Hot Chicken');
    expect(out.items.map((i) => i.name)).toEqual(expect.arrayContaining(['薯条', '鸡翅']));
    const list2 = objects();
    const fries2 = squareItem(list2, 'Fries');
    const twin2 = structuredClone(fries2);
    twin2.id = 'TWIN_FRIES';
    for (const v of twin2.item_data!.variations ?? []) v.id = `TWIN_${v.id}`;
    twin2.item_data!.name = 'Fríes';
    list2.push(twin2);
    const names = normalizeCatalog(list2, LOC, 'Carolina Hot Chicken').items.map((i) => i.name);
    expect(names.filter((n) => n === 'Fries' || n === 'Fríes')).toHaveLength(1);
  });
});

describe('TASK-042: SQUARE_MENU_ONLY (solo el menú elegido)', () => {
  const sections = (menuName: string) => {
    const root = fixture.objects.find(
      (o) =>
        o.type === 'CATEGORY' &&
        (o as { category_data?: { name?: string } }).category_data?.name === menuName,
    )!;
    return new Set(
      fixture.objects
        .filter(
          (o) =>
            o.type === 'CATEGORY' &&
            (o as { category_data?: { parent_category?: { id?: string } } }).category_data
              ?.parent_category?.id === root.id,
        )
        .map((o) => o.id!),
    );
  };

  it('solo categorías e ítems de las secciones de CAROLINA NEW, sin "More"', () => {
    const chosen = sections('CAROLINA NEW');
    const full = normalizeCatalog(objects(), LOC, 'CAROLINA NEW');
    const only = normalizeCatalog(objects(), LOC, 'CAROLINA NEW', new Set(), true);
    expect(only.menuName).toBe('CAROLINA NEW');
    expect(only.categories.length).toBeGreaterThan(0);
    expect(only.categories.every((c) => chosen.has(c.squareId))).toBe(true);
    expect(only.categories.map((c) => c.name)).not.toContain('More');
    expect(only.items.every((i) => chosen.has(i.categorySquareId))).toBe(true);
    // El modo completo trae además lo de fuera del menú.
    expect(full.items.length).toBeGreaterThan(only.items.length);
    const used = new Set(only.items.flatMap((i) => i.groupIds));
    expect(only.groups.every((g) => used.has(g.squareId))).toBe(true);
  });

  const rootId = (menuName: string) =>
    fixture.objects.find(
      (o) =>
        o.type === 'CATEGORY' &&
        (o as { category_data?: { name?: string } }).category_data?.name === menuName,
    )!.id!;

  it('ítem en una categoría común y en una sección del menú: entra, en la del menú', () => {
    const chosen = sections('CAROLINA NEW');
    const list = objects();
    const common = list.find(
      (o) =>
        o.type === 'CATEGORY' &&
        !(o as { category_data?: { parent_category?: { id?: string } } }).category_data
          ?.parent_category?.id &&
        (o as { category_data?: { category_type?: string } }).category_data?.category_type !==
          'MENU_CATEGORY',
    )!;
    const base = normalizeCatalog(objects(), LOC, 'CAROLINA NEW', new Set(), true).items[0]!;
    const item = list.find((o) => o.id === base.squareItemId) as SquareItem;
    item.item_data!.categories = [{ id: common.id! }, ...(item.item_data!.categories ?? [])];
    const only = normalizeCatalog(list, LOC, 'CAROLINA NEW', new Set(), true);
    const out = only.items.find((i) => i.squareItemId === base.squareItemId)!;
    expect(chosen.has(out.categorySquareId)).toBe(true);
    expect(only.categories.map((c) => c.sortOrder)).toEqual(only.categories.map((_, i) => i));
  });

  it('ítem colgado directo del menú raíz (sin sección): queda fuera', () => {
    const list = objects();
    const base = normalizeCatalog(objects(), LOC, 'CAROLINA NEW', new Set(), true).items[0]!;
    const item = list.find((o) => o.id === base.squareItemId) as SquareItem;
    item.item_data!.categories = [{ id: rootId('CAROLINA NEW') }];
    item.item_data!.category_id = undefined;
    const only = normalizeCatalog(list, LOC, 'CAROLINA NEW', new Set(), true);
    expect(only.items.map((i) => i.squareItemId)).not.toContain(base.squareItemId);
  });

  it('con categorías vinculadas del menú viejo: mismos nombres y orden de CAROLINA NEW', () => {
    const fresh = normalizeCatalog(objects(), LOC, 'CAROLINA NEW', new Set(), true);
    const linked = sections('Carolina Hot Chicken');
    const migrated = normalizeCatalog(objects(), LOC, 'CAROLINA NEW', linked, true);
    expect(migrated.categories.map((c) => c.name)).toEqual(fresh.categories.map((c) => c.name));
    expect(migrated.items.map((i) => i.squareItemId).sort()).toEqual(
      fresh.items.map((i) => i.squareItemId).sort(),
    );
  });

  it('SquareSettings.menuOnly: solo "true" lo activa', () => {
    const settingsWith = (value: string | undefined) =>
      new SquareSettings({
        get: (key: string) => (key === 'SQUARE_MENU_ONLY' ? value : undefined),
      } as never);
    expect(settingsWith('true').menuOnly).toBe(true);
    expect(settingsWith('TRUE').menuOnly).toBe(true);
    expect(settingsWith('false').menuOnly).toBe(false);
    expect(settingsWith(undefined).menuOnly).toBe(false);
  });
});
