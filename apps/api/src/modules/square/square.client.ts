import { Injectable } from '@nestjs/common';

import type { CatalogObject, SquareLocation } from './square-catalog';
import { SquareSettings } from './square.settings';

/** Misma versión que la web de Carolina (functions/src/square.ts), probada en producción. */
export const SQUARE_VERSION = '2025-01-23';
/** Square tarda o la respuesta se pierde: se corta y se trata como "sin respuesta". */
export const SQUARE_TIMEOUT_MS = 8_000;
/** Imágenes del catálogo: tope de tamaño y tiempo de descarga. */
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 15_000;
/** Páginas del listado de catálogo (100 objetos c/u en Square). */
const CATALOG_MAX_PAGES = 50;

export const SQUARE_CLIENT = Symbol('SQUARE_CLIENT');

export interface SquareErrorDetail {
  category?: string;
  code?: string;
  detail?: string;
  field?: string;
}

/**
 * Error de Square. `status` 0 = sin respuesta (red, timeout, cuerpo cortado): el resultado
 * de la llamada es desconocido. Nunca lleva el token ni el cuerpo del request.
 */
export class SquareApiError extends Error {
  constructor(
    readonly status: number,
    readonly errors: SquareErrorDetail[] = [],
  ) {
    const first = errors[0];
    super(
      status === 0
        ? 'Square no respondió'
        : `Square respondió ${status}${first?.code ? ` ${first.code}` : ''}${first?.field ? ` (${first.field})` : ''}`,
    );
  }

  get code(): string | undefined {
    return this.errors[0]?.code;
  }
}

export interface SquareMoney {
  amount?: number;
  currency?: string;
}

export interface SquareOrderLineItem {
  uid?: string;
  name?: string;
  quantity?: string;
  catalog_object_id?: string;
  variation_total_price_money?: SquareMoney;
  total_money?: SquareMoney;
  modifiers?: { catalog_object_id?: string; name?: string; total_price_money?: SquareMoney }[];
}

export interface SquareTender {
  id?: string;
  payment_id?: string;
  amount_money?: SquareMoney;
}

export interface SquareFulfillment {
  uid?: string;
  type?: string;
  state?: string;
}

export interface SquareOrder {
  id?: string;
  location_id?: string;
  reference_id?: string;
  state?: string;
  version?: number;
  line_items?: SquareOrderLineItem[];
  total_money?: SquareMoney;
  total_tax_money?: SquareMoney;
  total_discount_money?: SquareMoney;
  tenders?: SquareTender[];
  fulfillments?: SquareFulfillment[];
}

export interface SquarePayment {
  id?: string;
  status?: string;
  order_id?: string;
  amount_money?: SquareMoney;
  total_money?: SquareMoney;
}

export interface SquarePaymentLink {
  id?: string;
  version?: number;
  order_id?: string;
  url?: string;
  long_url?: string;
}

/**
 * `checkout_options.accepted_payment_methods` del Payment Link (referencia `AcceptedPaymentMethods`
 * de Square). Igual mandan los ajustes del vendedor y la elegibilidad de cada método.
 */
export interface SquareAcceptedPaymentMethods {
  apple_pay?: boolean;
  google_pay?: boolean;
  cash_app_pay?: boolean;
  afterpay_clearpay?: boolean;
  bank_account?: boolean;
}

export interface CreatePaymentLinkResult {
  paymentLink: SquarePaymentLink;
  order: SquareOrder | undefined;
}

export interface DownloadedImage {
  buffer: Buffer;
  contentType: string;
}

/**
 * Lo que la API usa de Square. Inyectable (`SQUARE_CLIENT`): los tests lo reemplazan por un
 * fake; en producción es `HttpSquareClient` (fetch, sin SDK).
 */
export interface SquareClient {
  /** Catálogo completo (ITEM, CATEGORY, MODIFIER_LIST, IMAGE), todas las páginas. */
  listCatalog(): Promise<CatalogObject[]>;
  retrieveLocation(locationId: string): Promise<SquareLocation>;
  /** `POST /v2/orders/calculate`: totales sin crear la orden. */
  calculateOrder(order: Record<string, unknown>): Promise<SquareOrder>;
  /** `POST /v2/online-checkout/payment-links` con `order` (Square crea orden + link). */
  createPaymentLink(body: Record<string, unknown>): Promise<CreatePaymentLinkResult>;
  /** Borra el link (nadie puede pagar más con él). 404 = ya no existe: no es error. */
  deletePaymentLink(linkId: string): Promise<void>;
  /** null si Square no la encuentra (404). */
  retrieveOrder(orderId: string): Promise<SquareOrder | null>;
  getPayment(paymentId: string): Promise<SquarePayment | null>;
  /** Descarga una imagen del catálogo (URL ya validada contra los hosts de Square). */
  fetchImage(url: string): Promise<DownloadedImage>;
}

@Injectable()
export class HttpSquareClient implements SquareClient {
  constructor(private readonly settings: SquareSettings) {}

  async listCatalog(): Promise<CatalogObject[]> {
    const out: CatalogObject[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < CATALOG_MAX_PAGES; page++) {
      const query = new URLSearchParams({ types: 'ITEM,CATEGORY,MODIFIER_LIST,IMAGE' });
      if (cursor) query.set('cursor', cursor);
      const data = await this.call<{ objects?: CatalogObject[]; cursor?: string }>(
        'GET',
        `/v2/catalog/list?${query.toString()}`,
      );
      out.push(...(data.objects ?? []));
      cursor = data.cursor;
      if (!cursor) return out;
    }
    throw new Error(`Catálogo de Square con más de ${CATALOG_MAX_PAGES} páginas`);
  }

  async retrieveLocation(locationId: string): Promise<SquareLocation> {
    const data = await this.call<{ location?: SquareLocation }>(
      'GET',
      `/v2/locations/${encodeURIComponent(locationId)}`,
    );
    if (!data.location) throw new SquareApiError(404, [{ code: 'NOT_FOUND' }]);
    return data.location;
  }

  async calculateOrder(order: Record<string, unknown>): Promise<SquareOrder> {
    const data = await this.call<{ order?: SquareOrder }>('POST', '/v2/orders/calculate', {
      order,
    });
    if (!data.order) throw new SquareApiError(502);
    return data.order;
  }

  async createPaymentLink(body: Record<string, unknown>): Promise<CreatePaymentLinkResult> {
    const data = await this.call<{
      payment_link?: SquarePaymentLink;
      related_resources?: { orders?: SquareOrder[] };
    }>('POST', '/v2/online-checkout/payment-links', body);
    if (!data.payment_link?.id || !data.payment_link.url) throw new SquareApiError(502);
    return { paymentLink: data.payment_link, order: data.related_resources?.orders?.[0] };
  }

  async deletePaymentLink(linkId: string): Promise<void> {
    try {
      await this.call('DELETE', `/v2/online-checkout/payment-links/${encodeURIComponent(linkId)}`);
    } catch (error) {
      if (error instanceof SquareApiError && error.status === 404) return;
      throw error;
    }
  }

  async retrieveOrder(orderId: string): Promise<SquareOrder | null> {
    try {
      const data = await this.call<{ order?: SquareOrder }>(
        'GET',
        `/v2/orders/${encodeURIComponent(orderId)}`,
      );
      return data.order ?? null;
    } catch (error) {
      if (error instanceof SquareApiError && error.status === 404) return null;
      throw error;
    }
  }

  async getPayment(paymentId: string): Promise<SquarePayment | null> {
    try {
      const data = await this.call<{ payment?: SquarePayment }>(
        'GET',
        `/v2/payments/${encodeURIComponent(paymentId)}`,
      );
      return data.payment ?? null;
    } catch (error) {
      if (error instanceof SquareApiError && error.status === 404) return null;
      throw error;
    }
  }

  async fetchImage(url: string): Promise<DownloadedImage> {
    // Sin credenciales: las imágenes del catálogo son públicas (CDN de Square).
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Imagen de Square: HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > IMAGE_MAX_BYTES) {
      await response.body?.cancel();
      throw new Error('Imagen de Square demasiado grande');
    }
    const buffer = await readCapped(response, IMAGE_MAX_BYTES);
    return { buffer, contentType: response.headers.get('content-type') ?? '' };
  }

  private async call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    let data: (T & { errors?: SquareErrorDetail[] }) | undefined;
    try {
      response = await fetch(`${this.settings.baseUrl}${path}`, {
        method,
        headers: {
          'Square-Version': SQUARE_VERSION,
          Authorization: `Bearer ${this.settings.accessToken}`,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(SQUARE_TIMEOUT_MS),
      });
      data = (await response.json()) as T & { errors?: SquareErrorDetail[] };
    } catch {
      throw new SquareApiError(0);
    }
    if (!response.ok) throw new SquareApiError(response.status, data?.errors ?? []);
    return data;
  }
}

/**
 * Lee el cuerpo por stream contando bytes y corta apenas pasa `maxBytes`: sin `content-length`
 * (o con uno falso) nunca se junta en memoria más que el tope.
 */
export async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Imagen de Square demasiado grande');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}
