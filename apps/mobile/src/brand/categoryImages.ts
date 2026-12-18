import buildBrandImages from 'virtual:brand-category-images';
import { IS_BUILD_BRAND } from './runtime';

/**
 * Category tiles packaged with the brand (`categoryImages` in its brand file). Categories come
 * from the POS with ids that change on every sync, so the stable key is the name.
 */

/**
 * Lower case, accents stripped, every run of anything that is not a letter or digit (`&`,
 * spaces, punctuation) → one hyphen: "Sliders & Signature" → `sliders-signature`.
 */
export const categoryImageKey = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** The tiles of this run's brand: only the build brand has its files in the bundle. */
export const CATEGORY_IMAGES: Readonly<Record<string, string>> = IS_BUILD_BRAND
  ? buildBrandImages
  : {};

/** The tile for a category name, or undefined (the card keeps its icon). */
export const categoryImageUrl = (
  name: string,
  images: Readonly<Record<string, string>> = CATEGORY_IMAGES,
): string | undefined => {
  const key = categoryImageKey(name);
  return key && Object.hasOwn(images, key) ? images[key] : undefined;
};
