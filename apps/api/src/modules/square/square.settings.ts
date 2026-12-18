import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type SquareEnv = 'sandbox' | 'production';

const DEFAULT_MENU_NAME = 'Carolina Hot Chicken';
const DEFAULT_SYNC_INTERVAL_MIN = 15;
const DEFAULT_PAYMENT_TTL_MIN = 30;
const DEFAULT_APP_URL_SCHEME = 'com.carolinahotchicken.app';
/** Ítem de configuración de puntos en el catálogo de Square (TASK-048). */
export const DEFAULT_REWARDS_ITEM_NAME = 'App Rewards';

function intOr(raw: string | undefined, fallback: number, min: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

/**
 * Configuración de la integración con Square (TASK-037/038), por instalación (env).
 * Carolina corre `TENANT_MODE=single`: una sola marca, una sola cuenta de Square.
 *
 * Sin `SQUARE_ACCESS_TOKEN` (o sin location/tenant) la integración está APAGADA: menú, pedidos y
 * cobro funcionan como siempre (pago en el local). El token nunca se loguea.
 */
@Injectable()
export class SquareSettings {
  readonly accessToken: string;
  readonly env: SquareEnv;
  readonly locationId: string;
  readonly tenantSlug: string;
  /** `SQUARE_TENANT_SLUG` tal cual (sin caer a `TENANT_SLUG`). */
  readonly explicitTenantSlug: string;
  /** Menú raíz (MENU_CATEGORY) de Square que se importa. */
  readonly menuName: string;
  /** `SQUARE_MENU_ONLY=true`: solo los ítems del menú `menuName` (sin el resto del catálogo). */
  readonly menuOnly: boolean;
  /**
   * Ítem del catálogo de Square con los puntos de la app (TASK-048): sus variaciones dicen, con
   * el precio, el bono de registro, los puntos por $1 y los del QR. No entra al menú.
   */
  readonly rewardsItemName: string;
  /** Minutos entre syncs automáticos del catálogo. 0 = apagado. */
  readonly syncIntervalMin: number;
  readonly webhookSignatureKey: string;
  /** URL exacta registrada en la suscripción de webhooks: entra en la firma. */
  readonly webhookUrl: string;
  readonly paymentTtlMin: number;
  /** Base pública de la API (`https://api.example.com`) para el `redirect_url` del cobro. */
  readonly publicApiUrl: string;
  /**
   * Esquema propio de la app para volver del navegador (`<scheme>://orders/<id>`): el bundle id
   * en minúsculas (RFC 3986). null si `APP_URL_SCHEME` no es un esquema válido (sin link).
   */
  readonly appUrlScheme: string | null;
  /** Job de vencimiento de pagos (cada minuto). `false` en tests. */
  readonly paymentExpiryEnabled: boolean;

  constructor(config: ConfigService) {
    const get = (key: string) => config.get<string>(key)?.trim() ?? '';
    this.accessToken = get('SQUARE_ACCESS_TOKEN');
    this.env = get('SQUARE_ENV') === 'production' ? 'production' : 'sandbox';
    this.locationId = get('SQUARE_LOCATION_ID');
    // En single el slug por defecto es el de la instalación.
    this.explicitTenantSlug = get('SQUARE_TENANT_SLUG');
    this.tenantSlug = this.explicitTenantSlug || get('TENANT_SLUG');
    this.menuName = get('SQUARE_MENU_NAME') || DEFAULT_MENU_NAME;
    this.menuOnly = get('SQUARE_MENU_ONLY').toLowerCase() === 'true';
    this.rewardsItemName = get('SQUARE_REWARDS_ITEM_NAME') || DEFAULT_REWARDS_ITEM_NAME;
    this.syncIntervalMin = intOr(
      config.get<string>('SQUARE_SYNC_INTERVAL_MIN'),
      DEFAULT_SYNC_INTERVAL_MIN,
      0,
    );
    this.webhookSignatureKey = get('SQUARE_WEBHOOK_SIGNATURE_KEY');
    this.webhookUrl = get('SQUARE_WEBHOOK_URL');
    this.paymentTtlMin = intOr(
      config.get<string>('SQUARE_PAYMENT_TTL_MIN'),
      DEFAULT_PAYMENT_TTL_MIN,
      1,
    );
    this.publicApiUrl = (get('PUBLIC_API_URL') || get('PUBLIC_ORIGIN')).replace(/\/+$/, '');
    const scheme = (get('APP_URL_SCHEME') || DEFAULT_APP_URL_SCHEME).toLowerCase();
    this.appUrlScheme = /^[a-z][a-z0-9+.-]*$/.test(scheme) ? scheme : null;
    this.paymentExpiryEnabled = get('SQUARE_PAYMENT_EXPIRY_ENABLED') !== 'false';
  }

  /** La instalación tiene Square configurado (token, location y marca). */
  get enabled(): boolean {
    return !!this.accessToken && !!this.locationId && !!this.tenantSlug;
  }

  /**
   * Square a medias para esta marca: hay configuración explícita de Square (slug propio o
   * location) pero falta el token. Solo `TENANT_SLUG` no cuenta: es una instalación sin Square.
   */
  incompleteFor(tenantSlug: string): boolean {
    const explicit = !!this.explicitTenantSlug || !!this.locationId;
    return explicit && !this.accessToken && tenantSlug === this.tenantSlug;
  }

  /** Square cobra los pedidos de esta marca. */
  enabledFor(tenantSlug: string): boolean {
    return this.enabled && tenantSlug === this.tenantSlug;
  }

  get baseUrl(): string {
    return this.env === 'production'
      ? 'https://connect.squareup.com'
      : 'https://connect.squareupsandbox.com';
  }
}
