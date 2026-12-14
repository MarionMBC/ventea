import { readFileSync } from 'node:fs';

import {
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

  it('solo las categorías del menú raíz elegido, en su orden', () => {
    expect(menu.menuName).toBe('Carolina Hot Chicken');
    expect(menu.categories.map((c) => c.name)).toEqual([
      'Carolina Meals',
      'Sliders & Signature',
      'Tenders',
      'Wings',
      'Sides',
      'Family Packs',
      'Carolina Favorites',
      'Carolina Bites',
      'Fried Shrimp',
      'Drinks',
    ]);
    expect(menu.categories.map((c) => c.sortOrder)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('ítems fuera del menú, sin precio fijo o de otro menú no entran', () => {
    const names = menu.items.map((i) => i.name);
    expect(names).not.toContain('Combo 1'); // sin precio
    expect(names).not.toContain('Inferno Mix Bowl'); // sin categoría del menú
    expect(names).not.toContain('Fountain Small'); // categoría raíz de otro menú
    expect(names).toEqual(
      expect.arrayContaining(['Carolina 1', 'Carolina 2', 'Tenders', 'Wings', 'Fries']),
    );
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

  it('agotado en la location o ausente → no disponible; todas las variaciones agotadas → ítem no disponible', () => {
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
    expect(itemNamed(out, 'Fries').isAvailable).toBe(false);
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
