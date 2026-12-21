import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { buildConfigSchema, type BuildConfig } from '@ventea/shared';

// La misma validación que hace `vite.config.ts` de la app: si pasa acá, pasa en el build.
import { parseBrandConfig, type BrandConfig } from '../../../apps/mobile/src/brand/brandConfig';
import { VERSION } from './paths';

export type { BrandConfig };

/**
 * `apiBaseUrl` de la plataforma (`https://api.ventea.tech/api`) → el origen que espera
 * `brand.config.json` (`https://api.ventea.tech`).
 */
export function apiOrigin(apiBaseUrl: string): string {
  const url = new URL(apiBaseUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`API no http(s): ${apiBaseUrl}`);
  }
  return url.origin;
}

export function parseBuildConfig(input: unknown): BuildConfig {
  const result = buildConfigSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`build-config inválido: ${issue?.path.join('.')} ${issue?.message}`);
  }
  return result.data;
}

export interface BrandFromBuildConfigOptions {
  /** Pisa la API que respondió (p. ej. build contra una API local para producción). */
  appApiUrl?: string | null;
  /** Solo si el build lleva el `google-services.json` de la marca. */
  pushEnabled: boolean;
}

/** `GET …/app/build-config` → `brand.config.json` (el contrato de TASK-018). */
export function brandFromBuildConfig(
  config: BuildConfig,
  options: BrandFromBuildConfigOptions,
): BrandConfig {
  const b = config.branding;
  const served = apiOrigin(config.apiBaseUrl);
  const apiUrl = apiOrigin(options.appApiUrl ?? config.apiBaseUrl);
  // Medios servidos por la API que respondió → la misma ruta en la API de la app.
  const media = (url: string | null) =>
    url && apiUrl !== served && new URL(url).origin === served
      ? `${apiUrl}${new URL(url).pathname}`
      : url;
  return parseBrandConfig({
    tenantSlug: config.tenant.slug,
    apiUrl,
    appName: b.appDisplayName,
    bundleId: config.app.bundleId,
    colors: { primary: b.primaryColor, secondary: b.secondaryColor, accent: b.accentColor },
    logoUrl: media(b.logoUrl),
    iconUrl: media(b.iconUrl),
    defaultLanguage: b.language,
    currency: config.tenant.currency,
    push: { enabled: options.pushEnabled },
  });
}

/**
 * Textos de la ficha de tienda propios de la marca (TASK-053). Solo los usa el generador de
 * `store-listing.md`; la app los ignora. Límites de App Store Connect / Play Console.
 */
export interface StoreTexts {
  /** Subtítulo de App Store (≤ 30). */
  subtitle: string | null;
  /** Descripción corta de Play (≤ 80). La de la plataforma, si existe, manda. */
  shortDescription: string | null;
  /** Descripción larga (≤ 4000). Reemplaza la plantilla genérica. */
  description: string | null;
  /** Sitio web (https). El de la plataforma, si existe, manda. */
  websiteUrl: string | null;
}

const isHttpsUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.');
  } catch {
    return false;
  }
};

const STORE_LIMITS = { subtitle: 30, shortDescription: 80, description: 4000 } as const;

export function parseStoreTexts(value: unknown, file: string): StoreTexts | null {
  if (value === undefined) return null;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${file}: "store" debe ser un objeto`);
  }
  const raw = value as Record<string, unknown>;
  const text = (key: keyof typeof STORE_LIMITS): string | null => {
    const v = raw[key];
    if (v === undefined) return null;
    if (typeof v !== 'string' || v.trim() === '' || v.length > STORE_LIMITS[key]) {
      throw new Error(
        `${file}: "store.${key}" debe ser texto de 1 a ${STORE_LIMITS[key]} caracteres`,
      );
    }
    return v;
  };
  const site = raw.websiteUrl;
  if (site !== undefined && (typeof site !== 'string' || site.length > 2048 || !isHttpsUrl(site))) {
    throw new Error(`${file}: "store.websiteUrl" debe ser una URL https`);
  }
  return {
    subtitle: text('subtitle'),
    shortDescription: text('shortDescription'),
    description: text('description'),
    websiteUrl: (site as string | undefined) ?? null,
  };
}

export interface BrandFile {
  brand: BrandConfig;
  store: StoreTexts | null;
  /**
   * Identidad de una app ya publicada (p. ej. Carolina: 1.2.0, build ≥ 4): la versión y el
   * build number mínimos con los que sigue. Solo los usa el generador; la app los ignora.
   */
  version: string | null;
  buildNumber: number | null;
}

export function readBrandFile(file: string): BrandFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`No se pudo leer ${file}: ${(error as Error).message}`, { cause: error });
  }
  const brand = parseBrandConfig(raw);
  const { version, buildNumber, store } = raw as {
    version?: unknown;
    buildNumber?: unknown;
    store?: unknown;
  };
  if (version !== undefined && (typeof version !== 'string' || !VERSION.test(version))) {
    throw new Error(`${file}: "version" debe ser X.Y.Z`);
  }
  if (
    buildNumber !== undefined &&
    (typeof buildNumber !== 'number' || !Number.isInteger(buildNumber) || buildNumber < 1)
  ) {
    throw new Error(`${file}: "buildNumber" debe ser un entero positivo`);
  }
  return {
    brand,
    store: parseStoreTexts(store, file),
    version: (version as string | undefined) ?? null,
    buildNumber: (buildNumber as number | undefined) ?? null,
  };
}

/** El archivo de `brandsDir` cuyo `tenantSlug` es `slug` (`brand.carolina.json` → carolina-hot-chicken). */
export function findBrandFile(brandsDir: string, slug: string): string {
  const matches = readdirSync(brandsDir)
    .filter((name) => /^brand\..+\.json$/.test(name))
    .map((name) => path.join(brandsDir, name))
    .filter((file) => {
      try {
        return (
          (JSON.parse(readFileSync(file, 'utf8')) as { tenantSlug?: unknown }).tenantSlug === slug
        );
      } catch {
        return false;
      }
    });
  if (matches.length === 0)
    throw new Error(`Ningún archivo de ${brandsDir} tiene tenantSlug "${slug}"`);
  if (matches.length > 1)
    throw new Error(`Varios archivos con tenantSlug "${slug}": ${matches.join(', ')}`);
  return matches[0]!;
}

/**
 * Versión X.Y.Z (compartida entre marcas) y build number (por marca, siempre creciente:
 * es el `versionCode` de Android y el `CFBundleVersion` de iOS).
 */
export function resolveVersion(options: {
  flag: string | null;
  platform: string | null;
  fallback: string;
}): string {
  const version = options.flag ?? options.platform ?? options.fallback;
  if (!VERSION.test(version)) throw new Error(`Versión inválida (X.Y.Z): "${version}"`);
  return version;
}

/**
 * El build number nunca baja: el siguiente a lo último que registró la plataforma, al último
 * generado en local, y como mínimo el `buildNumber` del archivo de marca (lo ya publicado).
 * `--build-number` puede saltar hacia adelante, nunca por debajo de ese piso.
 */
export function resolveBuildNumber(options: {
  flag: number | null;
  platform: number | null;
  fileMinimum?: number | null;
  localLast: number | null;
}): number {
  const floor = Math.max(
    (options.platform ?? 0) + 1,
    options.fileMinimum ?? 1,
    (options.localLast ?? 0) + 1,
  );
  if (options.flag !== null && options.flag < floor) {
    throw new Error(
      `--build-number ${options.flag} es menor que el siguiente permitido (${floor}): ` +
        'Android y iOS rechazan un build number que no sube',
    );
  }
  return options.flag ?? floor;
}

/** El build-config tiene que ser de la marca pedida: si no, se firmaría con el keystore de otra. */
export function assertSameTenant(config: BuildConfig, slug: string): void {
  if (config.tenant.slug !== slug) {
    throw new Error(`La plataforma devolvió la marca "${config.tenant.slug}", no "${slug}"`);
  }
}

/** Archivo de marca si existe (modo api: aporta el mínimo de una app ya publicada). */
export function optionalBrandFile(brandsDir: string, slug: string): BrandFile | null {
  let file: string;
  try {
    file = findBrandFile(brandsDir, slug);
  } catch (error) {
    if ((error as Error).message.startsWith('Ningún archivo')) return null;
    throw error;
  }
  return readBrandFile(file);
}

/** El build number más alto ya generado en local (`dist-apps/<slug>/<version>+<build>`). */
export function lastLocalBuildNumber(slugDistDir: string): number | null {
  let entries: string[];
  try {
    entries = readdirSync(slugDistDir);
  } catch {
    return null;
  }
  const numbers = entries
    .map((name) => /^\d+\.\d+\.\d+\+(\d+)$/.exec(name)?.[1])
    .filter((value): value is string => value !== undefined)
    .map(Number);
  return numbers.length ? Math.max(...numbers) : null;
}

export function mobileVersion(mobileDir: string): string {
  return (
    JSON.parse(readFileSync(path.join(mobileDir, 'package.json'), 'utf8')) as { version: string }
  ).version;
}
