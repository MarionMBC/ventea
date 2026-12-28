import type { ApiOrder, ApiOrderLine, ApiOrderStatus } from '../../api/types';
import { TERMINAL_ORDER_STATUSES } from '../../api/types';
import type { CartLine, Order, OrderStatus } from '../../types/order';
import type { Product } from '../../types/product';

/** Looks a dish up in the current menu; the order line only keeps a snapshot, with no photo. */
export type FindProduct = (id: string | undefined) => Product | undefined;

/**
 * API order → the `Order` the cards and the tracking screen were built for.
 *
 * Status mapping (Ventea TASK-001): the tracking timeline keeps its four steps,
 * and the third one — "On the way" in the delivery design — reads "Ready for
 * pickup", because every order is pickup for now.
 *   confirmed → received · preparing → kitchen · ready → onTheWay
 *   completed → delivered · cancelled → cancelled
 * `pending_payment` (online payment, TASK-039) is a state of its own —
 * "Waiting for payment" — off the timeline: the kitchen has not got it yet.
 * `draft` never reaches a customer; if one ever does, it sits on the first
 * step rather than breaking the screen.
 */
const statusMap: Record<ApiOrderStatus, OrderStatus> = {
  draft: 'received',
  pending_payment: 'awaitingPayment',
  confirmed: 'received',
  preparing: 'kitchen',
  ready: 'onTheWay',
  completed: 'delivered',
  cancelled: 'cancelled',
};

export const mapOrderStatus = (status: ApiOrderStatus): OrderStatus => statusMap[status];

/** The Orders "Active" filter: what the kitchen still has to hand over, or the guest to pay. */
export const ACTIVE_ORDER_STATUSES: readonly ApiOrderStatus[] = [
  'pending_payment',
  'confirmed',
  'preparing',
  'ready',
];

export const isActiveOrder = (order: Pick<ApiOrder, 'status'>): boolean =>
  ACTIVE_ORDER_STATUSES.includes(order.status);

/** Tracking stops polling once the order can no longer change. */
export const isTerminalOrder = (order: Pick<ApiOrder, 'status'>): boolean =>
  TERMINAL_ORDER_STATUSES.includes(order.status);

/**
 * An order line rendered with CartItemCard. The line is a snapshot, not a
 * product, so it gets a minimal product built from the snapshot: name, unit
 * price; the card shows its placeholder. Every chosen option is listed.
 */
export const mapOrderLine = (line: ApiOrderLine, findProduct?: FindProduct): CartLine => ({
  id: line.id,
  product: {
    /* The item may have left the menu since; the line id keeps the key unique. */
    id: line.menuItemId ?? line.id,
    name: line.nameSnapshot,
    shortDescription: '',
    description: '',
    categoryId: '',
    price: line.unitPriceCents / 100,
    tags: [],
    /* The photo comes from the live menu; a dish that left the menu keeps the placeholder. */
    imageUrl: findProduct?.(line.menuItemId ?? undefined)?.imageUrl,
  },
  quantity: line.quantity,
  extras: line.selectedOptions.map((option, index) => ({
    id: option.id ?? `${line.id}-${index}`,
    name: option.nameSnapshot,
    price: option.priceDeltaCents / 100,
  })),
  selectedOptionIds: line.selectedOptions
    .map((option) => option.id)
    .filter((id): id is string => id !== null),
  lineTotal: line.totalCents / 100,
});

/**
 * Already charged by Square (TASK-038): the API answers 409 ORDER_ALREADY_PAID to a cancel —
 * the money would need a refund in Square — so the app never offers it.
 */
export const isPaidOnline = (order: Pick<ApiOrder, 'paymentStatus' | 'payment'>): boolean =>
  order.paymentStatus === 'paid' || order.payment?.provider === 'square';

export const mapOrder = (order: ApiOrder, findProduct?: FindProduct): Order => ({
  id: order.id,
  reference: order.code,
  placedAt: order.placedAt,
  status: mapOrderStatus(order.status),
  total: order.totalCents / 100,
  summary: order.lines.map((line) => `${line.quantity}× ${line.nameSnapshot}`).join(' · '),
  lines: order.lines.map((line) => mapOrderLine(line, findProduct)),
  mode: order.fulfillmentType === 'delivery' ? 'delivery' : 'pickup',
  subtotal: order.subtotalCents / 100,
  discount: order.discountCents / 100,
  tax: order.taxCents / 100,
  pointsEarned: order.pointsEarned,
  pointsRedeemed: order.pointsRedeemed,
  cancellable: order.status === 'confirmed' && !isPaidOnline(order),
  ...(order.status === 'pending_payment' && order.payment?.checkoutUrl
    ? {
        paymentUrl: order.payment.checkoutUrl,
        ...(order.payment.expiresAt ? { paymentExpiresAt: order.payment.expiresAt } : {}),
      }
    : {}),
});
