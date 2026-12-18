import { describe, expect, test } from 'vitest';
import carolinaFile from '../../brands/brand.carolina.json';
import { parseBrandConfig } from './brandConfig';
import { CATEGORY_IMAGES, categoryImageKey, categoryImageUrl } from './categoryImages';

/** Categories Carolina sells today (Square, `GET /api/menu`, 2026-12-17). */
const CAROLINA_LIVE_CATEGORIES = [
  'Carolina Meals',
  'Carolina Favorites',
  'Wings',
  'Sides',
  'Family Packs',
  'Sliders & Signature',
  'Carolina Fire Mozz',
  'Tenders',
  'Carolina Bites',
  'Fried Shrimp',
  'Drinks',
];

describe('categoryImageKey', () => {
  test.each([
    ['Sliders & Signature', 'sliders-signature'],
    ['Carolina Fire Mozz', 'carolina-fire-mozz'],
    ['  Fried  Shrimp! ', 'fried-shrimp'],
    ['Café Ñandú', 'cafe-nandu'],
    ['TENDERS', 'tenders'],
    ['Combo #1 (2 pzas)', 'combo-1-2-pzas'],
    ['&&', ''],
  ])('%s → %s', (name, key) => {
    expect(categoryImageKey(name)).toBe(key);
  });
});

describe('categoryImageUrl', () => {
  const images = { tenders: '/assets/tenders-abc.webp', 'sliders-signature': '/assets/s.webp' };

  test('finds the tile by normalised name', () => {
    expect(categoryImageUrl('Tenders', images)).toBe('/assets/tenders-abc.webp');
    expect(categoryImageUrl('Sliders & Signature', images)).toBe('/assets/s.webp');
  });

  test('no tile for an unknown or empty name, nor for inherited keys', () => {
    expect(categoryImageUrl('Salsas', images)).toBeUndefined();
    expect(categoryImageUrl('', images)).toBeUndefined();
    expect(categoryImageUrl('constructor', images)).toBeUndefined();
  });

  test('the template brand of the test build ships no tiles', () => {
    expect(CATEGORY_IMAGES).toEqual({});
    expect(categoryImageUrl('Tenders')).toBeUndefined();
  });
});

describe('Carolina tiles', () => {
  const carolina = parseBrandConfig(carolinaFile);
  const declared = carolina.categoryImages ?? {};
  /* Paths only (lazy glob): which files the brand assets folder really has. */
  const files = new Set(
    Object.keys(import.meta.glob('../../brands/assets/carolina-hot-chicken/**/*')).map((file) =>
      file.replace('../../brands/assets/carolina-hot-chicken/', ''),
    ),
  );

  test('every declared tile is a file in the brand assets folder', () => {
    expect(Object.keys(declared)).toHaveLength(12);
    expect(carolina.tenantSlug).toBe('carolina-hot-chicken');
    for (const file of Object.values(declared)) {
      expect(files.has(file), file).toBe(true);
    }
  });

  test('every live category has its tile', () => {
    for (const name of CAROLINA_LIVE_CATEGORIES) {
      expect(declared, name).toHaveProperty([categoryImageKey(name)]);
    }
  });
});
