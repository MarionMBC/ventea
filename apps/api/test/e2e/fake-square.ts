import { readFileSync } from 'node:fs';

import type { ConfigService } from '@nestjs/config';

import type {
  CatalogObject,
  SquareItem,
  SquareLocation,
  SquareModifierList,
} from '@/modules/square/square-catalog';
import {
  SquareApiError,
  type CreatePaymentLinkResult,
  type DownloadedImage,
  type SquareClient,
  type SquareOrder,
  type SquareOrderLineItem,
  type SquarePayment,
} from '@/modules/square/square.client';
import { SquareSettings } from '@/modules/square/square.settings';

export const FAKE_LOCATION_ID = 'L_CAROLINA';

interface Fixture {
  objects: CatalogObject[];
  location: SquareLocation;
}

/** Catálogo real recortado de Carolina (test/fixtures/square-catalog-carolina.json). */
export function carolinaFixture(): Fixture {
  return JSON.parse(
    readFileSync(new URL('../fixtures/square-catalog-carolina.json', import.meta.url), 'utf8'),
  ) as Fixture;
}

/** `SquareSettings` armado con valores fijos (sin leer el entorno de los e2e). */
export function squareSettings(values: Record<string, string>): SquareSettings {
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  return new SquareSettings(config);
}

/** Nombre de cada variación del ítem «App Rewards» (TASK-048/052). */
const REWARDS_VARIATIONS = {
  signup: 'Sign up',
  perDollar: 'Per $1',
  qr: 'QR scan',
  pointValue: 'Point value',
  minRedeem: 'Min redeem',
} as const;

export type RewardsPrices = Partial<Record<keyof typeof REWARDS_VARIATIONS, number>>;

/**
 * Ítem de configuración de puntos «App Rewards» en todas las locations: precio de cada variación
 * en centavos (precio = valor). Una clave ausente = sin esa variación.
 */
export function rewardsItem(prices: RewardsPrices, id = 'APP_REWARDS'): SquareItem {
  return {
    type: 'ITEM',
    id,
    present_at_all_locations: true,
    item_data: {
      name: 'App Rewards',
      variations: Object.entries(prices).map(([key, cents]) => ({
        type: 'ITEM_VARIATION',
        id: `${id}_${key}`,
        present_at_all_locations: true,
        item_variation_data: {
          name: REWARDS_VARIATIONS[key as keyof typeof REWARDS_VARIATIONS],
          pricing_type: 'FIXED_PRICING',
          price_money: { amount: cents, currency: 'USD' },
        },
      })),
    },
  } as SquareItem;
}

type FailingMethod =
  'calculateOrder' | 'createPaymentLink' | 'deletePaymentLink' | 'retrieveOrder' | 'listCatalog';

/**
 * Square en memoria para los e2e (TASK-037/038). Calcula totales como Square (precio de la
 * variación + modificadores, por cantidad, − descuentos + impuesto aditivo `taxBps` si la orden pide `auto_apply_taxes`), crea
 * órdenes y links idempotentes por `idempotency_key` y deja simular el pago con `pay()`.
 */
export class FakeSquareClient implements SquareClient {
  objects: CatalogObject[];
  location: SquareLocation;
  /** Impuesto aditivo en puntos básicos (1000 = 10 %). */
  taxBps = 0;
  /** Centavos que Square suma a cada línea (simula un precio cambiado en Square). */
  priceDriftCents = 0;
  failing = new Set<FailingMethod>();
  readonly orders = new Map<string, SquareOrder>();
  readonly payments = new Map<string, SquarePayment>();
  readonly links = new Map<string, { id: string; orderId: string; deleted: boolean }>();
  readonly linkBodies: Record<string, unknown>[] = [];
  private readonly byIdempotencyKey = new Map<string, CreatePaymentLinkResult>();
  private seq = 0;

  constructor(fixture: Fixture = carolinaFixture()) {
    this.objects = fixture.objects;
    this.location = fixture.location;
  }

  item(name: string): SquareItem {
    const found = this.objects.find(
      (o) => o.type === 'ITEM' && (o as SquareItem).item_data?.name === name,
    );
    if (!found) throw new Error(`No está "${name}" en el catálogo fake`);
    return found as SquareItem;
  }

  removeItem(name: string): void {
    const item = this.item(name);
    this.objects = this.objects.filter((o) => o !== item);
  }

  listCatalog(): Promise<CatalogObject[]> {
    if (this.failing.has('listCatalog')) return Promise.reject(new SquareApiError(0));
    return Promise.resolve(structuredClone(this.objects));
  }

  retrieveLocation(locationId: string): Promise<SquareLocation> {
    if (locationId !== FAKE_LOCATION_ID) return Promise.reject(new SquareApiError(404));
    return Promise.resolve(structuredClone(this.location));
  }

  calculateOrder(order: Record<string, unknown>): Promise<SquareOrder> {
    if (this.failing.has('calculateOrder')) return Promise.reject(new SquareApiError(0));
    try {
      return Promise.resolve(this.price(order));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  createPaymentLink(body: Record<string, unknown>): Promise<CreatePaymentLinkResult> {
    if (this.failing.has('createPaymentLink')) return Promise.reject(new SquareApiError(500));
    const key = String(body.idempotency_key);
    const previous = this.byIdempotencyKey.get(key);
    if (previous) return Promise.resolve(structuredClone(previous));
    const draft = body.order as Record<string, unknown>;
    // Square real (sandbox, CA6): fulfillment y buyer_email juntos ⇒ 400 CONFLICTING_PARAMETERS.
    const prepopulated = body.pre_populated_data as Record<string, unknown> | undefined;
    if (Array.isArray(draft.fulfillments) && prepopulated?.buyer_email) {
      return Promise.reject(
        new SquareApiError(400, [
          { code: 'CONFLICTING_PARAMETERS', category: 'INVALID_REQUEST_ERROR' },
        ]),
      );
    }
    this.linkBodies.push(body);
    const priced = this.price(draft);
    const orderId = `SQ_ORDER_${++this.seq}`;
    const order: SquareOrder = {
      ...priced,
      id: orderId,
      location_id: String(draft.location_id),
      reference_id: String(draft.reference_id),
      state: 'OPEN',
      version: 1,
      tenders: [],
      fulfillments: [{ uid: `F_${orderId}`, type: 'PICKUP', state: 'PROPOSED' }],
    };
    this.orders.set(orderId, order);
    const link = { id: `LINK_${this.seq}`, orderId, deleted: false };
    this.links.set(link.id, link);
    const result: CreatePaymentLinkResult = {
      paymentLink: {
        id: link.id,
        version: 1,
        order_id: orderId,
        url: `https://square.link/u/${link.id}`,
      },
      order: structuredClone(order),
    };
    this.byIdempotencyKey.set(key, result);
    return Promise.resolve(structuredClone(result));
  }

  deletePaymentLink(linkId: string): Promise<void> {
    if (this.failing.has('deletePaymentLink')) return Promise.reject(new SquareApiError(500));
    const link = this.links.get(linkId);
    if (link) link.deleted = true;
    return Promise.resolve();
  }

  retrieveOrder(orderId: string): Promise<SquareOrder | null> {
    if (this.failing.has('retrieveOrder')) return Promise.reject(new SquareApiError(0));
    const order = this.orders.get(orderId);
    return Promise.resolve(order ? structuredClone(order) : null);
  }

  getPayment(paymentId: string): Promise<SquarePayment | null> {
    const payment = this.payments.get(paymentId);
    return Promise.resolve(payment ? structuredClone(payment) : null);
  }

  fetchImage(): Promise<DownloadedImage> {
    return Promise.reject(new Error('sin imágenes en el fake'));
  }

  /** El cliente paga la orden (lo que hace el checkout de Square). */
  /** Pago de la orden; `tipCents` va aparte como en Square (amount_money = sin propina). */
  pay(orderId: string, amountCents?: number, status = 'COMPLETED', tipCents = 0): SquarePayment {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`No existe la orden ${orderId}`);
    const amount = amountCents ?? order.total_money?.amount ?? 0;
    const payment: SquarePayment = {
      id: `PAY_${orderId}`,
      status,
      order_id: orderId,
      amount_money: { amount: amount - tipCents, currency: 'USD' },
      total_money: { amount, currency: 'USD' },
    };
    this.payments.set(payment.id!, payment);
    order.tenders = [
      { id: `T_${orderId}`, payment_id: payment.id, amount_money: payment.amount_money },
    ];
    order.version = (order.version ?? 1) + 1;
    return payment;
  }

  /** La cocina mueve el pedido en el POS. */
  setFulfillmentState(orderId: string, state: string): void {
    const order = this.orders.get(orderId);
    if (!order?.fulfillments?.[0]) throw new Error(`No existe la orden ${orderId}`);
    order.fulfillments[0].state = state;
    if (state === 'COMPLETED') order.state = 'COMPLETED';
    if (state === 'CANCELED') order.state = 'CANCELED';
  }

  /** Precio como Square: catálogo por id de variación y modificador. */
  private price(order: Record<string, unknown>): SquareOrder {
    const variations = new Map<string, number>();
    const modifiers = new Map<string, number>();
    for (const o of this.objects) {
      if (o.type === 'ITEM') {
        for (const v of (o as SquareItem).item_data?.variations ?? []) {
          const amount = v.item_variation_data?.price_money?.amount;
          if (v.id && typeof amount === 'number') variations.set(v.id, amount);
        }
      }
      if (o.type === 'MODIFIER_LIST') {
        for (const m of (o as SquareModifierList).modifier_list_data?.modifiers ?? []) {
          if (m.id) modifiers.set(m.id, m.modifier_data?.price_money?.amount ?? 0);
        }
      }
    }
    const lines = (order.line_items ?? []) as SquareOrderLineItem[];
    const priced = lines.map((line) => {
      const quantity = Number(line.quantity ?? '1');
      const unit = variations.get(line.catalog_object_id ?? '');
      if (unit === undefined) throw new SquareApiError(404, [{ code: 'NOT_FOUND' }]);
      const mods = (line.modifiers ?? []).map((m) => {
        const amount = modifiers.get(m.catalog_object_id ?? '');
        if (amount === undefined) throw new SquareApiError(404, [{ code: 'NOT_FOUND' }]);
        return {
          catalog_object_id: m.catalog_object_id,
          total_price_money: { amount: amount * quantity },
        };
      });
      return {
        ...line,
        variation_total_price_money: { amount: (unit + this.priceDriftCents) * quantity },
        modifiers: mods,
      };
    });
    const subtotal = priced.reduce(
      (sum, line) =>
        sum +
        line.variation_total_price_money.amount +
        line.modifiers.reduce((s, m) => s + m.total_price_money.amount, 0),
      0,
    );
    const discounts = (order.discounts ?? []) as { amount_money?: { amount?: number } }[];
    const discount = discounts.reduce((sum, d) => sum + (d.amount_money?.amount ?? 0), 0);
    // Square real: sin `auto_apply_taxes` los impuestos del catálogo no se cobran (TASK-057).
    const pricing = order.pricing_options as { auto_apply_taxes?: boolean } | undefined;
    const taxBps = pricing?.auto_apply_taxes ? this.taxBps : 0;
    const tax = Math.round(((subtotal - discount) * taxBps) / 10_000);
    return {
      line_items: priced,
      total_discount_money: { amount: discount },
      total_tax_money: { amount: tax },
      total_money: { amount: subtotal - discount + tax },
    };
  }
}
