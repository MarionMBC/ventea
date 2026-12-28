import { BadGatewayException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';

import { SquareSyncService } from '@/modules/square/square-sync.service';
import {
  SQUARE_CLIENT,
  SquareApiError,
  type SquareAcceptedPaymentMethods,
  type SquareClient,
  type SquareOrder,
} from '@/modules/square/square.client';
import { SquareSettings } from '@/modules/square/square.settings';
import type { PrismaClientExtended } from '@/prisma/prisma.client';
import { PRISMA } from '@/prisma/prisma.module';

/** Prefijo del `reference_id` de las órdenes de la app en Square (el webhook ignora el resto). */
export const APP_REFERENCE_PREFIX = 'app-';
/** Square: `ticket_name` (lo que ve la cocina) hasta 30 caracteres. */
const TICKET_NAME_MAX = 30;
const NOTE_MAX = 500;

/** 409 con `code: MENU_CHANGED`: el precio de Square no coincide con el de Ventea. */
export function menuChanged(): ConflictException {
  return new ConflictException({
    message: 'El menú cambió; recarga el menú y vuelve a intentar',
    code: 'MENU_CHANGED',
  });
}

/** 502 con `code: PAYMENT_PROVIDER_UNAVAILABLE`: Square no respondió bien. */
export function providerUnavailable(): BadGatewayException {
  return new BadGatewayException({
    message: 'No pudimos conectar con el sistema de pagos; intenta de nuevo en un momento',
    code: 'PAYMENT_PROVIDER_UNAVAILABLE',
  });
}

/**
 * Billeteras habilitadas en la página de pago (TASK-047): Apple Pay en Safari/iOS y Google Pay
 * en Chrome/Android, además de tarjeta. Square las muestra solo donde el dispositivo las admite.
 */
export const ACCEPTED_PAYMENT_METHODS: SquareAcceptedPaymentMethods = {
  apple_pay: true,
  google_pay: true,
};

/** Resultado del cobro según Square. */
export type SquarePaymentState = 'paid' | 'unpaid' | 'missing';

/** Teléfono en E.164 (lo que acepta Square) o null: un teléfono raro no frena el cobro. */
export function e164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+'))
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

/** Nombre del pedido en POS/cocina: corte por caracteres (no parte un emoji). */
export function appTicketName(name: string): string {
  return Array.from(`APP · ${name}`).slice(0, TICKET_NAME_MAX).join('');
}

/**
 * Cobro de pedidos de la app con Square (TASK-038, docs/square-integration.md). Arma la orden de
 * Square desde el pedido de Ventea, la valida con `orders/calculate` y crea el Payment Link
 * (Checkout API). Nunca dentro de una transacción de base: son llamadas de red.
 */
@Injectable()
export class SquareCheckoutService {
  private readonly logger = new Logger(SquareCheckoutService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    @Inject(SQUARE_CLIENT) private readonly square: SquareClient,
    private readonly settings: SquareSettings,
    private readonly catalogSync: SquareSyncService,
  ) {}

  /**
   * Crea (o recupera: idempotency key derivada del pedido) orden + link de pago y los guarda.
   * El total del pedido pasa a ser el de Square (impuesto aditivo incluido). Lanza
   * `menuChanged()` si el subtotal o el descuento de Square no coinciden (y dispara un resync)
   * o `providerUnavailable()` si Square falla.
   */
  async start(tenantId: string, orderId: string): Promise<void> {
    const order = await this.prisma.order.findFirstOrThrow({
      where: { tenantId, id: orderId },
      include: {
        tenant: { select: { name: true, currency: true } },
        customer: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            isGuest: true,
            contactEmail: true,
          },
        },
        lines: {
          where: { tenantId },
          include: {
            menuItem: { select: { squareVariationId: true } },
            options: {
              where: { tenantId },
              include: {
                option: { select: { squareId: true, group: { select: { squareId: true } } } },
              },
            },
          },
        },
      },
    });

    const currency = order.tenant.currency.trim();
    const lineItems = order.lines.map((line) => {
      const size = line.options.find((o) => o.option?.group.squareId?.endsWith(':size'));
      const variationId = size ? size.option!.squareId : line.menuItem?.squareVariationId;
      const modifiers = line.options.filter((o) => o !== size).map((o) => o.option?.squareId);
      // Un ítem u opción que no vino de Square (o que se borró) no se puede cobrar en Square.
      if (!variationId || modifiers.some((id) => !id)) throw menuChanged();
      return {
        catalog_object_id: variationId,
        quantity: String(line.quantity),
        ...(modifiers.length
          ? { modifiers: modifiers.map((id) => ({ catalog_object_id: id! })) }
          : {}),
        ...(line.notes ? { note: line.notes.slice(0, NOTE_MAX) } : {}),
      };
    });
    const discounts =
      order.discountCents > 0
        ? [
            {
              uid: 'rewards',
              name: 'Rewards points',
              type: 'FIXED_AMOUNT',
              amount_money: { amount: order.discountCents, currency },
              scope: 'ORDER',
            },
          ]
        : [];
    const base = {
      location_id: this.settings.locationId,
      line_items: lineItems,
      // Square solo aplica los impuestos del catálogo a una orden por API si se le pide.
      pricing_options: { auto_apply_taxes: true },
      ...(discounts.length ? { discounts } : {}),
    };

    // 1) Cotización sin efectos: si Square no cobra lo mismo, no se crea nada en Square.
    const quote = await this.call(() => this.square.calculateOrder(base));
    const expected = { subtotal: order.subtotalCents, discount: order.discountCents };
    const totals = squareTotals(quote);
    if (!totals || totals.subtotal !== expected.subtotal || totals.discount !== expected.discount) {
      this.logger.warn(
        `Pedido ${order.code}: Square cotiza ${JSON.stringify(totals)} y Ventea ${JSON.stringify(expected)}`,
      );
      this.catalogSync.trigger('menu-changed');
      throw menuChanged();
    }

    // 2) Orden + link. La misma clave devuelve el mismo link (reintento sin duplicar).
    const customerName =
      [order.customer?.firstName, order.customer?.lastName].filter(Boolean).join(' ').trim() ||
      'App customer';
    const phone = e164(order.customer?.phone);
    // Invitado (TASK-047): su `email` es interno; el recibo va al de contacto.
    const email = order.customer?.isGuest ? order.customer.contactEmail : order.customer?.email;
    const created = await this.call(() =>
      this.square.createPaymentLink({
        idempotency_key: `app-link-${order.id}`,
        description: `Order ${order.code}`,
        order: {
          ...base,
          reference_id: `${APP_REFERENCE_PREFIX}${order.id}`,
          source: { name: `${order.tenant.name} app` },
          ticket_name: appTicketName(customerName),
          fulfillments: [
            {
              type: 'PICKUP',
              state: 'PROPOSED',
              pickup_details: {
                recipient: {
                  display_name: customerName,
                  ...(email ? { email_address: email } : {}),
                  ...(phone ? { phone_number: phone } : {}),
                },
                ...(order.scheduledFor
                  ? { schedule_type: 'SCHEDULED', pickup_at: order.scheduledFor.toISOString() }
                  : { schedule_type: 'ASAP' }),
                note: `APP ORDER ${order.code}`,
              },
            },
          ],
        },
        checkout_options: {
          ask_for_shipping_address: false,
          accepted_payment_methods: ACCEPTED_PAYMENT_METHODS,
          ...(this.settings.publicApiUrl
            ? {
                redirect_url: `${this.settings.publicApiUrl}/api/payments/square/return?order=${order.id}`,
              }
            : {}),
        },
        // Sin `pre_populated_data`: con fulfillment, Square rechaza `buyer_email`
        // (400 CONFLICTING_PARAMETERS, verificado en sandbox). Email y teléfono van en el
        // `recipient` del PICKUP.
        payment_note: `App order ${order.code}`,
      }),
    );
    const linkTotal = created.order?.total_money?.amount ?? totals.total;
    const squareOrderId = created.paymentLink.order_id ?? created.order?.id;
    if (!squareOrderId || linkTotal !== totals.total) {
      // El catálogo cambió entre la cotización y el link: nadie puede pagar ese link.
      await this.deactivate(created.paymentLink.id ?? null);
      this.catalogSync.trigger('menu-changed');
      throw menuChanged();
    }

    const saved = await this.prisma.order.updateMany({
      where: { tenantId, id: order.id, status: 'pending_payment' },
      data: {
        squareOrderId,
        squarePaymentLinkId: created.paymentLink.id ?? null,
        squareCheckoutUrl: created.paymentLink.url ?? created.paymentLink.long_url ?? null,
        taxCents: totals.total - totals.subtotal + totals.discount,
        totalCents: totals.total,
      },
    });
    if (saved.count === 0) {
      // Otro pedido concurrente con la misma clave lo descartó: este link no debe quedar vivo.
      await this.deactivate(created.paymentLink.id ?? null);
      throw providerUnavailable();
    }
  }

  /**
   * Estado del cobro en Square: pagado si los pagos COMPLETED de la orden cubren su total.
   * Lanza `SquareApiError` si Square no responde (el llamador decide).
   */
  async paymentState(squareOrderId: string): Promise<SquarePaymentState> {
    const order = await this.square.retrieveOrder(squareOrderId);
    if (!order) return 'missing';
    const total = order.total_money?.amount;
    if (typeof total !== 'number') return 'unpaid';
    let paid = 0;
    for (const tender of order.tenders ?? []) {
      if (!tender.payment_id) continue;
      const payment = await this.square.getPayment(tender.payment_id);
      // total_money = lo cobrado con propina incluida (amount_money la excluye).
      if (payment?.status === 'COMPLETED') {
        paid += payment.total_money?.amount ?? payment.amount_money?.amount ?? 0;
      }
    }
    return paid >= total && total > 0 ? 'paid' : 'unpaid';
  }

  /** Estado del fulfillment PICKUP de la orden en Square (cocina), o null. */
  async kitchenState(
    squareOrderId: string,
  ): Promise<{ state: string; fulfillment: string | null } | null> {
    const order = await this.square.retrieveOrder(squareOrderId);
    if (!order) return null;
    const pickup = (order.fulfillments ?? []).find((f) => f.type === 'PICKUP');
    return { state: order.state ?? '', fulfillment: pickup?.state ?? null };
  }

  /**
   * Borra el link de pago para que nadie pague después. Devuelve si quedó inutilizable (sin
   * link o 404 cuenta como borrado); false si Square falló: el llamador NO debe cancelar.
   */
  async deactivate(linkId: string | null): Promise<boolean> {
    if (!linkId) return true;
    try {
      await this.square.deletePaymentLink(linkId);
      return true;
    } catch (error) {
      this.logger.warn(
        `No se pudo borrar el link ${linkId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  /** Errores de Square → 502 con código; los HttpException propios pasan. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof SquareApiError) {
        // 400/404 de una línea = variación o modificador que ya no existe en Square.
        if (
          (error.status === 400 || error.status === 404) &&
          (error.code === 'NOT_FOUND' || error.errors.some((e) => e.field?.includes('line_items')))
        ) {
          this.catalogSync.trigger('menu-changed');
          throw menuChanged();
        }
        this.logger.error(`Square: ${error.message}`);
        throw providerUnavailable();
      }
      throw error;
    }
  }
}

/**
 * Totales de Square. subtotal = precio de lista de las líneas (variación × cantidad +
 * modificadores), como la web: NO `gross_sales_money`, que en EE. UU. descuenta impuesto incluido.
 */
export function squareTotals(
  order: SquareOrder,
): { subtotal: number; discount: number; total: number } | null {
  const total = order.total_money?.amount;
  if (typeof total !== 'number') return null;
  let subtotal = 0;
  for (const line of order.line_items ?? []) {
    const variation = line.variation_total_price_money?.amount;
    if (typeof variation !== 'number') return null;
    subtotal += variation;
    for (const modifier of line.modifiers ?? [])
      subtotal += modifier.total_price_money?.amount ?? 0;
  }
  return { subtotal, discount: order.total_discount_money?.amount ?? 0, total };
}
