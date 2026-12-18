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

  test('contact email is optional and trimmed', () => {
    expect(parseBrandConfig(valid)).not.toHaveProperty('contactEmail');
    expect(parseBrandConfig({ ...valid, contactEmail: ' info@demo.com ' }).contactEmail).toBe(
      'info@demo.com',
    );
    expect(
      parseBrandConfig({ ...valid, contactEmail: 'hi@xn--bcher-kva.example' }).contactEmail,
    ).toBe('hi@xn--bcher-kva.example');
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

  test('socialLogin (TASK-050): client IDs kept, empty placeholders mean off', () => {
    const web = '123-web.apps.googleusercontent.com';
    const ios = '123-ios.apps.googleusercontent.com';
    expect(
      parseBrandConfig({
        ...valid,
        socialLogin: { google: { webClientId: web, iosClientId: ios }, apple: { enabled: true } },
      }).socialLogin,
    ).toEqual({ google: { webClientId: web, iosClientId: ios }, apple: { enabled: true } });
    expect(
      parseBrandConfig({
        ...valid,
        socialLogin: { google: { webClientId: '', iosClientId: '' }, apple: { enabled: false } },
      }),
    ).not.toHaveProperty('socialLogin');
    expect(
      parseBrandConfig({ ...valid, socialLogin: { google: { webClientId: web } } }).socialLogin,
    ).toEqual({ google: { webClientId: web } });
  });

  test.each([
    ['a client ID that is not Google', { google: { webClientId: 'abc' } }],
    [
      'an iOS client ID without the web one',
      { google: { iosClientId: '1-a.apps.googleusercontent.com' } },
    ],
    ['apple without enabled', { apple: {} }],
    ['socialLogin that is not an object', 'yes'],
  ])('socialLogin rejects %s', (_name, socialLogin) => {
    expect(() => parseBrandConfig({ ...valid, socialLogin })).toThrow(BrandConfigError);
  });

  test('a brand file that still lists delivery marketplaces builds without them (TASK-049)', () => {
    const brand = parseBrandConfig({
      ...valid,
      delivery: [{ name: 'DoorDash', url: 'https://order.online/store/1' }],
    });
    expect(brand).not.toHaveProperty('delivery');
  });

  test('Carolina is pickup only: no delivery marketplaces, its own contact email', () => {
    const raw = readJson('brands/brand.carolina.json');
    expect(raw).not.toHaveProperty('delivery');
    const carolina = parseBrandConfig(raw);
    expect(carolina.contactEmail).toBe('Info@carolinahotchicken.com');
    expect(carolina).not.toHaveProperty('delivery');
  });
});
