import { describe, expect, test } from 'vitest';
import template from '../../brand.config.json';
import carolinaFile from '../../brands/brand.carolina.json';
import demoFile from '../../brands/brand.demo-burgers.json';
import { BrandConfigError, parseBrandConfig } from './brandConfig';

const files: Record<string, unknown> = {
  'brand.config.json': template,
  'brands/brand.carolina.json': carolinaFile,
  'brands/brand.demo-burgers.json': demoFile,
};
const readJson = (file: string): unknown => files[file];

const valid = {
  tenantSlug: 'demo-burgers',
  apiUrl: 'https://api.ventea.tech/',
  appName: 'Demo Burgers',
  bundleId: 'app.ventea.demoburgers',
  colors: { primary: '#2E6FE2', secondary: '#1F1D1B' },
  defaultLanguage: 'es',
};

describe('brand config', () => {
  test.each(['brand.config.json', 'brands/brand.carolina.json', 'brands/brand.demo-burgers.json'])(
    '%s is valid',
    (file) => {
      expect(() => parseBrandConfig(readJson(file))).not.toThrow();
    },
  );

  test('the template ships the provisional bundle id', () => {
    expect(parseBrandConfig(readJson('brand.config.json')).bundleId).toBe('app.ventea.template');
  });

  test('the two examples are different brands', () => {
    const carolina = parseBrandConfig(readJson('brands/brand.carolina.json'));
    const demo = parseBrandConfig(readJson('brands/brand.demo-burgers.json'));
    expect(carolina.tenantSlug).not.toBe(demo.tenantSlug);
    expect(carolina.colors.primary).not.toBe(demo.colors.primary);
    expect(carolina.bundleId).not.toBe(demo.bundleId);
  });

  test('lockLanguage is off unless the brand sets it to true', () => {
    expect(parseBrandConfig(valid).lockLanguage).toBeUndefined();
    expect(parseBrandConfig({ ...valid, lockLanguage: 'yes' }).lockLanguage).toBeUndefined();
    expect(parseBrandConfig({ ...valid, lockLanguage: true }).lockLanguage).toBe(true);
    expect(parseBrandConfig(readJson('brands/brand.carolina.json')).lockLanguage).toBe(true);
  });

  test('fills defaults and normalises the API origin', () => {
    const brand = parseBrandConfig(valid);
    expect(brand.apiUrl).toBe('https://api.ventea.tech');
    expect(brand.colors.accent).toBeNull();
    expect(brand.logoUrl).toBeNull();
    expect(brand.currency).toBe('USD');
    expect(brand.push.enabled).toBe(false);
  });

  test.each([
    ['a bad slug', { tenantSlug: 'Demo Burgers' }],
    ['a bundle id without dots', { bundleId: 'template' }],
    ['a colour that is not hex', { colors: { primary: 'blue' } }],
    ['no primary', { colors: {} }],
    ['an API URL with a path', { apiUrl: 'https://api.ventea.tech/api' }],
    ['a script URL as logo', { logoUrl: 'javascript:alert(1)' }],
    ['an unsupported language', { defaultLanguage: 'fr' }],
    ['a lower-case currency', { currency: 'usd' }],
    ['a contact that is not an email', { contactEmail: 'Info at carolina' }],
    ['a contact with mailto parameters', { contactEmail: 'a@b.co?cc=x@evil.com' }],
    ['a contact with a numeric TLD', { contactEmail: 'a@b.12' }],
    [
      'a delivery name with control characters',
      { delivery: [{ name: 'Door\nDash', url: 'https://x.com' }] },
    ],
    [
      'the same delivery URL twice',
      {
        delivery: [
          { name: 'A', url: 'https://x.com' },
          { name: 'B', url: 'https://x.com' },
        ],
      },
    ],
    ['delivery that is not a list', { delivery: { name: 'DoorDash' } }],
    ['a delivery link over http', { delivery: [{ name: 'DoorDash', url: 'http://x.com' }] }],
    ['a delivery script URL', { delivery: [{ name: 'X', url: 'javascript:alert(1)' }] }],
    ['a delivery link without name', { delivery: [{ name: ' ', url: 'https://x.com' }] }],
    [
      'more than four delivery links',
      {
        delivery: Array.from({ length: 5 }, (_, i) => ({
          name: `M${i}`,
          url: `https://m${i}.com`,
        })),
      },
    ],
    ['category images that are not an object', { categoryImages: ['tenders.webp'] }],
    ['a category image key that is not normalised', { categoryImages: { Tenders: 't.webp' } }],
    ['a category image outside the brand folder', { categoryImages: { tenders: '../x.webp' } }],
    ['an absolute category image path', { categoryImages: { tenders: '/etc/t.webp' } }],
    ['a category image that is not an image', { categoryImages: { tenders: 'tenders.svg' } }],
    [
      'more than sixty category images',
      {
        categoryImages: Object.fromEntries(
          Array.from({ length: 61 }, (_, i) => [`c${i}`, `c${i}.webp`]),
        ),
      },
    ],
  ])('rejects %s', (_label, override) => {
    expect(() => parseBrandConfig({ ...valid, ...override })).toThrow(BrandConfigError);
  });

  test('push is on only when explicitly true', () => {
    expect(parseBrandConfig({ ...valid, push: { enabled: 'yes' } }).push.enabled).toBe(false);
    expect(parseBrandConfig({ ...valid, push: { enabled: true } }).push.enabled).toBe(true);
  });

  test('contact email and delivery links are optional and trimmed', () => {
    const brand = parseBrandConfig(valid);
    expect(brand).not.toHaveProperty('contactEmail');
    expect(brand).not.toHaveProperty('delivery');
    expect(parseBrandConfig({ ...valid, delivery: [] })).not.toHaveProperty('delivery');
    const withLinks = parseBrandConfig({
      ...valid,
      contactEmail: ' info@demo.com ',
      delivery: [{ name: ' DoorDash ', url: 'https://order.online/store/1' }],
    });
    expect(withLinks.contactEmail).toBe('info@demo.com');
    expect(
      parseBrandConfig({ ...valid, contactEmail: 'hi@xn--bcher-kva.example' }).contactEmail,
    ).toBe('hi@xn--bcher-kva.example');
    expect(withLinks.delivery).toEqual([{ name: 'DoorDash', url: 'https://order.online/store/1' }]);
  });

  test('category images are optional and kept as declared', () => {
    expect(parseBrandConfig(valid)).not.toHaveProperty('categoryImages');
    expect(parseBrandConfig({ ...valid, categoryImages: {} })).not.toHaveProperty('categoryImages');
    expect(
      parseBrandConfig({ ...valid, categoryImages: { 'sliders-signature': 'categories/s.webp' } })
        .categoryImages,
    ).toEqual({ 'sliders-signature': 'categories/s.webp' });
    expect(parseBrandConfig(readJson('brands/brand.carolina.json')).categoryImages).toMatchObject({
      tenders: 'categories/tenders.webp',
      'sliders-signature': 'categories/sliders-signature.webp',
    });
    expect(parseBrandConfig(readJson('brands/brand.demo-burgers.json'))).not.toHaveProperty(
      'categoryImages',
    );
  });

  test('Carolina links DoorDash and Uber Eats like its website and uses its own contact email', () => {
    const carolina = parseBrandConfig(readJson('brands/brand.carolina.json'));
    expect(carolina.contactEmail).toBe('Info@carolinahotchicken.com');
    expect(carolina.delivery).toEqual([
      { name: 'DoorDash', url: 'https://order.online/store/50617091' },
      {
        name: 'Uber Eats',
        url: 'https://www.ubereats.com/store/carolina-hot-chicken/iG4Hq4p2VT2LtG3BeeqSOg',
      },
    ]);
    expect(parseBrandConfig(readJson('brands/brand.demo-burgers.json'))).not.toHaveProperty(
      'delivery',
    );
  });
});
