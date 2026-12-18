/**
 * Build-time brand: `brand.config.json` at the root of the app (written by the
 * brand generator, TASK-019), or the file named by `VENTEA_BRAND_FILE`.
 * Vite validates it with {@link parseBrandConfig} and injects it as
 * `__BRAND__`; `capacitor.config.ts` reads the same file for `appId`/`appName`.
 *
 * Only what must exist before the first request lives here. Colours, logo and
 * name are refreshed at runtime from `GET /api/tenant`, so a colour change in
 * the panel never needs a new store release.
 *
 * No zod on purpose: this module is also imported by `vite.config.ts`, and a
 * dozen fields are easier to read checked by hand.
 */

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface BrandConfig {
  /** Tenant this binary belongs to; sent as `X-Tenant-Slug`. */
  tenantSlug: string;
  /** API origin, without `/api`. */
  apiUrl: string;
  /** Name under the icon and in the header until `/api/tenant` answers. */
  appName: string;
  /** Store bundle id / Android applicationId. */
  bundleId: string;
  colors: {
    primary: string;
    secondary: string | null;
    accent: string | null;
  };
  logoUrl: string | null;
  iconUrl: string | null;
  /** Used when the device language is not one the app speaks. */
  defaultLanguage: Language;
  /** Ignore the device language: the app always speaks `defaultLanguage` (a brand sold in one language). */
  lockLanguage?: boolean;
  /** ISO 4217 until `/api/tenant` answers. */
  currency: string;
  push: {
    /**
     * Only true when the build ships the brand's Firebase config
     * (`google-services.json` / `GoogleService-Info.plist`). Without it the
     * native push plugin must never be called.
     */
    enabled: boolean;
  };
  /**
   * Only for a brand whose previous app stored its session under another
   * prefix (Carolina: `chc.`). See `legacyStorage.ts`.
   */
  legacyStoragePrefix?: string;
  /**
   * The restaurant's own contact address, shown in Privacy / Terms / Support. Without it
   * those pages show the platform's (`hola@ventea.tech`).
   */
  contactEmail?: string;
  /**
   * Marketplaces that deliver for the brand (DoorDash, Uber Eats…). The app only links to
   * their store page: the order is placed and paid there, never through our API.
   */
  delivery?: DeliveryLink[];
  /**
   * Sign in with Google / Apple (TASK-050). Native config only: the buttons also need the API to
   * say the provider is on for the brand (`/api/tenant` → `socialLogin`). Without it, no buttons.
   */
  socialLogin?: SocialLoginConfig;
}

export interface SocialLoginConfig {
  google?: {
    /** OAuth client ID of type "Web application": Android (Credential Manager) asks for this one. */
    webClientId: string;
    /** OAuth client ID of type "iOS". Without it, no Google button on iOS. */
    iosClientId?: string;
  };
  /** Sign in with Apple on iOS (the App ID needs the capability; see docs/white-label.md). */
  apple?: { enabled: true };
}

export interface DeliveryLink {
  /** Shown on the button, e.g. "DoorDash". */
  name: string;
  /** The brand's store page on that marketplace (https only). */
  url: string;
}

/** More than this would not fit as buttons on the home screen. */
export const MAX_DELIVERY_LINKS = 4;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const BUNDLE_ID = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const CURRENCY = /^[A-Z]{3}$/;
const STORAGE_PREFIX = /^[a-z][a-z0-9_-]{0,15}\.$/;

export class BrandConfigError extends Error {
  constructor(message: string) {
    super(`brand config: ${message}`);
    this.name = 'BrandConfigError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const requireString = (source: Record<string, unknown>, key: string, pattern?: RegExp): string => {
  const value = source[key];
  if (typeof value !== 'string' || !value.trim())
    throw new BrandConfigError(`"${key}" is required`);
  if (pattern && !pattern.test(value))
    throw new BrandConfigError(`"${key}" is not valid: ${value}`);
  return value.trim();
};

const optionalColor = (source: Record<string, unknown>, key: string): string | null => {
  const value = source[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new BrandConfigError(`"colors.${key}" must be a hex colour`);
  }
  return value;
};

/** http(s) only: a logo URL is rendered in an <img>, never as script. */
const optionalUrl = (source: Record<string, unknown>, key: string): string | null => {
  const value = source[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^https?:\/\/[^\s]+$/i.test(value)) {
    throw new BrandConfigError(`"${key}" must be an http(s) URL`);
  }
  return value;
};

/*
 * Pragmatic check: one @, a dot in the domain, no spaces. No `?&#%/` either: the address goes
 * into a `mailto:` link and must not carry query parameters. TLD may be punycode (`xn--…`).
 */
const EMAIL = /^[^\s@<>"?&#%/]+@[^\s@<>"?&#%/]+\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;
// eslint-disable-next-line no-control-regex -- the point is to reject control characters
const CONTROL = /[\u0000-\u001f\u007f]/;

const optionalEmail = (source: Record<string, unknown>, key: string): string | undefined => {
  const value = source[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 254 || !EMAIL.test(value.trim())) {
    throw new BrandConfigError(`"${key}" must be an email address`);
  }
  return value.trim();
};

const isHttpsUrl = (value: string): boolean => {
  if (/\s/.test(value)) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

/** https only: the link leaves the app for a third-party store page. */
const parseDelivery = (value: unknown): DeliveryLink[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new BrandConfigError('"delivery" must be a list');
  if (value.length > MAX_DELIVERY_LINKS) {
    throw new BrandConfigError(`"delivery" has at most ${MAX_DELIVERY_LINKS} links`);
  }
  const links = value.map((item, index) => {
    if (!isRecord(item)) throw new BrandConfigError(`"delivery[${index}]" must be an object`);
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || name.length > 40 || CONTROL.test(name)) {
      throw new BrandConfigError(`"delivery[${index}].name" is required (40 characters max)`);
    }
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!isHttpsUrl(url)) {
      throw new BrandConfigError(`"delivery[${index}].url" must be an https URL`);
    }
    return { name, url };
  });
  if (new Set(links.map((link) => link.url)).size !== links.length) {
    throw new BrandConfigError('"delivery" has the same URL twice');
  }
  return links.length > 0 ? links : undefined;
};

const GOOGLE_CLIENT_ID = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

const googleClientId = (source: Record<string, unknown>, key: string): string | undefined => {
  const value = source[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !GOOGLE_CLIENT_ID.test(value.trim())) {
    throw new BrandConfigError(`"socialLogin.google.${key}" is not a Google OAuth client ID`);
  }
  return value.trim();
};

/**
 * Empty client IDs are placeholders: the brand file can list the keys before the IDs exist, and
 * the provider stays off until they are filled in.
 */
const parseSocialLogin = (value: unknown): SocialLoginConfig | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw new BrandConfigError('"socialLogin" must be an object');
  const config: SocialLoginConfig = {};
  if (value.google !== undefined && value.google !== null) {
    if (!isRecord(value.google))
      throw new BrandConfigError('"socialLogin.google" must be an object');
    const webClientId = googleClientId(value.google, 'webClientId');
    const iosClientId = googleClientId(value.google, 'iosClientId');
    if (webClientId) config.google = { webClientId, ...(iosClientId ? { iosClientId } : {}) };
    else if (iosClientId) {
      throw new BrandConfigError('"socialLogin.google.webClientId" is required with iosClientId');
    }
  }
  if (value.apple !== undefined && value.apple !== null) {
    if (!isRecord(value.apple) || typeof value.apple.enabled !== 'boolean') {
      throw new BrandConfigError('"socialLogin.apple.enabled" must be true or false');
    }
    if (value.apple.enabled) config.apple = { enabled: true };
  }
  return config.google || config.apple ? config : undefined;
};

export const parseBrandConfig = (input: unknown): BrandConfig => {
  if (!isRecord(input)) throw new BrandConfigError('must be a JSON object');
  const colors = input.colors;
  if (!isRecord(colors)) throw new BrandConfigError('"colors" is required');
  const primary = optionalColor(colors, 'primary');
  if (!primary) throw new BrandConfigError('"colors.primary" is required');

  const apiUrl = requireString(input, 'apiUrl');
  if (!/^https?:\/\/[^\s/]+(:\d+)?\/?$/i.test(apiUrl)) {
    throw new BrandConfigError('"apiUrl" must be an http(s) origin without a path');
  }

  const language = input.defaultLanguage ?? 'en';
  if (!LANGUAGES.includes(language as Language)) {
    throw new BrandConfigError(`"defaultLanguage" must be one of ${LANGUAGES.join(', ')}`);
  }

  const push = isRecord(input.push) ? input.push : {};
  const contactEmail = optionalEmail(input, 'contactEmail');
  const delivery = parseDelivery(input.delivery);
  const socialLogin = parseSocialLogin(input.socialLogin);

  return {
    tenantSlug: requireString(input, 'tenantSlug', SLUG),
    apiUrl: apiUrl.replace(/\/+$/, ''),
    appName: requireString(input, 'appName'),
    bundleId: requireString(input, 'bundleId', BUNDLE_ID),
    colors: {
      primary,
      secondary: optionalColor(colors, 'secondary'),
      accent: optionalColor(colors, 'accent'),
    },
    logoUrl: optionalUrl(input, 'logoUrl'),
    iconUrl: optionalUrl(input, 'iconUrl'),
    defaultLanguage: language as Language,
    ...(input.lockLanguage === true ? { lockLanguage: true } : {}),
    currency: input.currency === undefined ? 'USD' : requireString(input, 'currency', CURRENCY),
    push: { enabled: push.enabled === true },
    ...(input.legacyStoragePrefix === undefined || input.legacyStoragePrefix === null
      ? {}
      : { legacyStoragePrefix: requireString(input, 'legacyStoragePrefix', STORAGE_PREFIX) }),
    ...(contactEmail ? { contactEmail } : {}),
    ...(delivery ? { delivery } : {}),
    ...(socialLogin ? { socialLogin } : {}),
  };
};
