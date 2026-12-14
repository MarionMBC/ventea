import { readFileSync } from 'node:fs';

import { normalizeCatalog, type CatalogObject } from '@/modules/square/square-catalog';

/**
 * Catálogo REAL de producción de Carolina (Square, local LK073724RZ6T4, descargado en solo
 * lectura el 2026-12-13, sin URLs ni secretos; copia de
 * `carolina-hot-chicken-web/functions/test-fixtures/catalog-prod-2026-12-13.json`). TASK-040:
 * el sync trae lo mismo que vende la web (main d2556d5): 63 ítems en 12 categorías.
 */
const LOC = 'LK073724RZ6T4';
const objects = JSON.parse(
  readFileSync(new URL('../fixtures/square-catalog-prod-2026-12-13.json', import.meta.url), 'utf8'),
) as CatalogObject[];
const menu = normalizeCatalog(objects, LOC, 'Carolina Hot Chicken');
const named = (name: string) => menu.items.filter((i) => i.name === name);
const categoryOf = (name: string) =>
  menu.categories.find((c) => c.squareId === named(name)[0]!.categorySquareId)!.name;
const itemsIn = (category: string) => {
  const id = menu.categories.find((c) => c.name === category)!.squareId;
  return menu.items
    .filter((i) => i.categorySquareId === id)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((i) => i.name);
};
const groupsOf = (name: string) =>
  named(name)[0]!.groupIds.map((id) => menu.groups.find((g) => g.squareId === id)!);

describe('normalizeCatalog con el catálogo real de producción (TASK-040)', () => {
  it('CA1: 63 ítems, todo lo vendible en el local (antes 26)', () => {
    expect(menu.items).toHaveLength(63);
    for (const name of [
      'Bone-In Wings',
      'Wings',
      '1 Liter Soda',
      'Kids Slider Meal',
      'Kids Tender Meal',
      'Chocolate Milkshake',
      'Oreo Milkshake',
      'Strawberry Milkshake',
      'Vanilla Milkshake',
      'Blue Cheese',
      'Ranch',
      'Carolina Fire Mozz',
      'Rice Bowl',
      'Game Day Feast',
      '10 Tenders, 10 Sliders, Large Fries, & 1 Liter Soda',
      '12 Sliders, Large Fries, & 1 Liter Soda',
      '12 Tenders, Large Fries, & 1 Liter Soda',
      '36 Wings, Fries, & 4 Cokes',
      '6 Tenders, 6 Sliders, Large Fries, & 1 Liter Soda',
    ]) {
      expect([name, named(name)]).toEqual([name, [expect.anything()]]);
    }
  });

  it('CA1: mismas categorías y en el mismo orden que la web; nunca cocina', () => {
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
      'Extras',
      'More',
    ]);
    expect(menu.categories.map((c) => c.sortOrder)).toEqual([...Array(12).keys()]);
    expect(new Set(menu.categories.map((c) => c.squareId)).size).toBe(12);
    expect(itemsIn('Wings')).toEqual(['Wings', 'Bone-In Wings']);
    expect(itemsIn('Extras')).toEqual(expect.arrayContaining(['Blue Cheese', 'Ranch']));
    expect(itemsIn('More')).toEqual(expect.arrayContaining(['1 Liter Soda', 'Game Day Feast']));
    expect(menu.categories.some((c) => c.name === 'Small Screen Routing')).toBe(false);
    // Cada ítem en una categoría del menú, con orden 0..n-1 dentro de ella.
    for (const category of menu.categories) {
      const sorted = menu.items
        .filter((i) => i.categorySquareId === category.squareId)
        .map((i) => i.sortOrder)
        .sort((a, b) => a - b);
      expect(sorted).toEqual([...sorted.keys()]);
    }
    expect(categoryOf('Bone-In Wings')).toBe('Wings');
  });

  it('CA1: fuera Combo 1 y la Soda de precio variable; sin duplicados', () => {
    expect(named('Combo 1')).toHaveLength(0);
    expect(named('Soda')).toHaveLength(1);
    expect(menu.items.filter((i) => /^bottled ?water$/i.test(i.name))).toHaveLength(1);
    expect(named('Smart Water')).toHaveLength(1);
    expect(menu.items.filter((i) => /^cole ?slaw$/i.test(i.name))).toHaveLength(1);
    expect(new Set(menu.items.map((i) => i.squareItemId)).size).toBe(63);
  });

  it('elecciones: Wings pide picante, salsa y empanizado; Carolina 2 extras con precio; packs con Soda Choice', () => {
    expect(groupsOf('Wings').map((g) => [g.name, g.minSelect, g.maxSelect])).toEqual([
      ['Size', 1, 1],
      ['Heat Level Choice', 1, 1],
      ['Wings sauce', 1, 1],
      ['Breading', 1, 1],
    ]);
    expect(groupsOf('Carolina 2').map((g) => [g.name, g.minSelect, g.maxSelect])).toEqual([
      ['Heat Level Choice', 1, 1],
      ['Meal Upgrades', 0, 1],
      ['Add-Ons', 0, 1],
    ]);
    expect(
      groupsOf('Carolina 2')
        .find((g) => g.name === 'Meal Upgrades')!
        .options.map((o) => o.priceDeltaCents),
    ).toEqual([249, 199, 300]);
    expect(
      groupsOf('Game Day Feast')
        .filter((g) => g.minSelect === 1 && g.name.startsWith('Soda Choice'))
        .map((g) => g.name),
    ).toEqual(['Soda Choice 1', 'Soda Choice 4', 'Soda Choice 2', 'Soda Choice 3']);
    expect(
      groupsOf('Kids Tender Meal')
        .filter((g) => g.minSelect === 0)
        .map((g) => [g.name, g.maxSelect]),
    ).toEqual([['Kids Drink Addition', 1]]);
  });

  it('picante "Heat Level" (MULTIPLE, sin mínimo) es elección obligatoria de UNO en los 9 ítems', () => {
    for (const name of [
      'Carolina 1',
      'Carolina Party Pack',
      'Loaded Carolina Fries',
      'Loaded Carolina Mac',
      'Dirty Carolina',
      'Carolina Fire Mozz',
      'Bites',
      'Fried Shrimp Basket Meal',
      'Carolina Bites',
    ]) {
      const heat = groupsOf(name).filter((g) => g.name.toLowerCase().startsWith('heat level'));
      expect([name, heat.map((g) => [g.name, g.minSelect, g.maxSelect])]).toEqual([
        name,
        [['Heat Level', 1, 1]],
      ]);
    }
    expect(groupsOf('Carolina 1').map((g) => [g.name, g.minSelect, g.maxSelect])).toContainEqual([
      'Heat Level',
      1,
      1,
    ]);
  });
});
