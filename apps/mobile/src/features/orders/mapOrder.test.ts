import { describe, expect, test } from 'vitest';
import type { ApiOrder, ApiOrderStatus } from '../../api/types';
import { isActiveOrder, isTerminalOrder, mapOrder, mapOrderStatus } from './mapOrder';

const order = (overrides: Partial<ApiOrder> = {}): ApiOrder => ({
  id: 'o-1',
  code: 'DB-4821',
  status: 'confirmed',
  paymentStatus: 'pending',
  fulfillmentType: 'pickup',
  locationId: 'l-1',
  lines: [
    {
      id: 'ln-1',
      menuItemId: 'item-1',
      nameSnapshot: 'Classic burger',
      quantity: 2,
      unitPriceCents: 1440,
      totalCents: 2880,
      selectedOptions: [
        { id: 'o-large', nameSnapshot: 'Large', priceDeltaCents: 0 },
        { id: null, nameSnapshot: 'Cheese', priceDeltaCents: 150 },
      ],
      notes: null,
    },
    {
      id: 'ln-2',
      menuItemId: 'item-2',
      nameSnapshot: 'Lemonade',
      quantity: 1,
      unitPriceCents: 320,
      totalCents: 320,
      selectedOptions: [],
      notes: null,
    },
  ],
  subtotalCents: 3200,
  discountCents: 500,
  taxCents: 0,
  totalCents: 2700,
  pointsEarned: 0,
  pointsRedeemed: 500,
  placedAt: '2026-10-08T15:00:00.000Z',
  scheduledFor: null,
  ...overrides,
});

describe('order status mapping', () => {
  test.each<[ApiOrderStatus, string]>([
    ['confirmed', 'received'],
    ['preparing', 'kitchen'],
    ['ready', 'onTheWay'],
    ['completed', 'delivered'],
    ['cancelled', 'cancelled'],
    ['draft', 'received'],
    ['pending_payment', 'awaitingPayment'],
  ])('%s → %s', (api, view) => {
    expect(mapOrderStatus(api)).toBe(view);
  });

  test('active = waiting for payment, confirmed, preparing, ready', () => {
    const active = (
      ['pending_payment', 'confirmed', 'preparing', 'ready', 'completed', 'cancelled'] as const
    ).filter((status) => isActiveOrder({ status }));
    expect(active).toEqual(['pending_payment', 'confirmed', 'preparing', 'ready']);
  });

  test('tracking stops polling only on completed and cancelled', () => {
    expect(isTerminalOrder({ status: 'ready' })).toBe(false);
    expect(isTerminalOrder({ status: 'completed' })).toBe(true);
    expect(isTerminalOrder({ status: 'cancelled' })).toBe(true);
  });
});

describe('mapOrder', () => {
  test('shows the amounts the API charged', () => {
    const view = mapOrder(order());
    expect(view).toMatchObject({
      reference: 'DB-4821',
      total: 27,
      subtotal: 32,
      discount: 5,
      mode: 'pickup',
    });
  });

  test('carries the tax the payment provider added', () => {
    expect(mapOrder(order({ taxCents: 293, totalCents: 2993 }))).toMatchObject({
      tax: 2.93,
      total: 29.93,
    });
  });

  test('summarises the lines', () => {
    expect(mapOrder(order()).summary).toBe('2× Classic burger · 1× Lemonade');
  });

  test('lines keep the API totals and list the chosen options', () => {
    const line = mapOrder(order()).lines[0]!;
    expect(line.lineTotal).toBe(28.8);
    expect(line.product.price).toBe(14.4);
    expect(line.extras.map((extra) => extra.name)).toEqual(['Large', 'Cheese']);
    expect(line.extras[1]?.price).toBe(1.5);
  });

  test('survives items and options deleted from the menu since the order', () => {
    const line = mapOrder(
      order({
        lines: [{ ...order().lines[0]!, menuItemId: null }],
      }),
    ).lines[0]!;
    expect(line.product.id).toBe('ln-1');
    expect(line.extras[1]?.id).toBe('ln-1-1');
    expect(line.selectedOptionIds).toEqual(['o-large']);
  });

  test('only a confirmed order can be cancelled', () => {
    expect(mapOrder(order()).cancellable).toBe(true);
    expect(mapOrder(order({ status: 'preparing' })).cancellable).toBe(false);
  });

  test('a confirmed order paid with Square cannot be cancelled (TASK-038)', () => {
    const paid = { provider: 'square' as const, checkoutUrl: null, expiresAt: null };
    expect(mapOrder(order({ paymentStatus: 'paid', payment: paid })).cancellable).toBe(false);
    expect(mapOrder(order({ payment: paid })).cancellable).toBe(false);
    expect(mapOrder(order({ paymentStatus: 'paid' })).cancellable).toBe(false);
    expect(mapOrder(order({ payment: paid })).paymentUrl).toBeUndefined();
  });

  test('an order waiting for its online payment carries its checkout link (TASK-039)', () => {
    const payment = {
      provider: 'square' as const,
      checkoutUrl: 'https://square.link/u/abc',
      expiresAt: '2026-10-08T15:30:00.000Z',
    };
    const view = mapOrder(order({ status: 'pending_payment', paymentStatus: 'pending', payment }));
    expect(view).toMatchObject({
      status: 'awaitingPayment',
      paymentUrl: 'https://square.link/u/abc',
      paymentExpiresAt: '2026-10-08T15:30:00.000Z',
      cancellable: false,
    });
    /* Once paid the link is gone, even if an API still sends it. */
    expect(mapOrder(order({ payment })).paymentUrl).toBeUndefined();
  });

  test('lines take their photo from the current menu; a dish that left it keeps none', () => {
    const find = (id?: string) =>
      id === 'item-1' ? ({ id, imageUrl: 'https://img/burger.webp' } as never) : undefined;
    const [burger, lemonade] = mapOrder(order(), find).lines;
    expect(burger?.product.imageUrl).toBe('https://img/burger.webp');
    expect(lemonade?.product.imageUrl).toBeUndefined();
    expect(mapOrder(order()).lines[0]?.product.imageUrl).toBeUndefined();
  });
});
