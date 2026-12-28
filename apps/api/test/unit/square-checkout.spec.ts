import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';

import { SquareCheckoutService } from '@/modules/orders/square-checkout.service';
import type { SquareSyncService } from '@/modules/square/square-sync.service';
import type { SquareClient, SquareOrder } from '@/modules/square/square.client';
import { SquareSettings } from '@/modules/square/square.settings';
import type { PrismaClientExtended } from '@/prisma/prisma.client';

/** Totales que devuelve el Square falso: 12,95 sin impuesto (cotización = link). */
const QUOTE: SquareOrder = {
  total_money: { amount: 1295, currency: 'USD' },
  line_items: [{ variation_total_price_money: { amount: 1295, currency: 'USD' } }],
};

interface CustomerRow {
  firstName: string | null;
  lastName: string | null;
  email: string;
  phone: string | null;
  isGuest: boolean;
  contactEmail: string | null;
}

/** Servicio con base y Square falsos: devuelve el body que recibió `createPaymentLink`. */
async function linkBodyFor(customer: CustomerRow): Promise<Record<string, unknown>> {
  const order = {
    id: 'order-1',
    code: 'CHC-1234',
    discountCents: 0,
    subtotalCents: 1295,
    scheduledFor: null,
    tenant: { name: 'Carolina', currency: 'USD' },
    customer,
    lines: [
      {
        quantity: 1,
        notes: null,
        menuItem: { squareVariationId: 'VAR_1' },
        options: [],
      },
    ],
  };
  const prisma = {
    order: {
      findFirstOrThrow: jest.fn(() => Promise.resolve(order)),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
  } as unknown as PrismaClientExtended;
  const createPaymentLink = jest.fn((body: Record<string, unknown>) => {
    void body;
    return Promise.resolve({
      paymentLink: { id: 'LINK_1', order_id: 'SQ_1', url: 'https://square.link/u/x' },
      order: QUOTE,
    });
  });
  const square = {
    calculateOrder: jest.fn(() => Promise.resolve(QUOTE)),
    createPaymentLink,
  } as unknown as SquareClient;
  const settings = new SquareSettings(
    new ConfigService({
      SQUARE_ACCESS_TOKEN: 'test-token',
      SQUARE_LOCATION_ID: 'LOC_1',
      SQUARE_TENANT_SLUG: 'carolina',
    }),
  );
  const sync = { trigger: jest.fn() } as unknown as SquareSyncService;

  await new SquareCheckoutService(prisma, square, settings, sync).start('tenant-1', order.id);
  expect(createPaymentLink).toHaveBeenCalledTimes(1);
  return createPaymentLink.mock.calls[0]![0];
}

const account: CustomerRow = {
  firstName: 'Ana',
  lastName: 'Pérez',
  email: 'ana@example.com',
  phone: '(803) 555-0100',
  isGuest: false,
  contactEmail: null,
};

describe('SquareCheckoutService — Payment Link (TASK-047)', () => {
  it('habilita Apple Pay y Google Pay en la página de pago', async () => {
    const body = await linkBodyFor(account);
    expect(body.checkout_options).toMatchObject({
      ask_for_shipping_address: false,
      accepted_payment_methods: { apple_pay: true, google_pay: true },
    });
  });

  it('pide a Square los impuestos del catálogo (TASK-057)', async () => {
    const body = await linkBodyFor(account);
    expect(body.order).toMatchObject({ pricing_options: { auto_apply_taxes: true } });
  });

  it('cuenta: el recipient lleva su email y el teléfono en E.164', async () => {
    const body = (await linkBodyFor(account)) as {
      order: { fulfillments: { pickup_details: { recipient: unknown } }[] };
    };
    expect(body.order.fulfillments[0]!.pickup_details.recipient).toEqual({
      display_name: 'Ana Pérez',
      email_address: 'ana@example.com',
      phone_number: '+18035550100',
    });
  });

  it('invitado: el recipient lleva el email de contacto, nunca el interno', async () => {
    const body = (await linkBodyFor({
      firstName: 'Leo',
      lastName: null,
      email: 'guest-0000@guest.invalid',
      phone: '+1 803 555 0199',
      isGuest: true,
      contactEmail: 'leo@example.com',
    })) as {
      order: { ticket_name: string; fulfillments: { pickup_details: { recipient: unknown } }[] };
    };
    expect(body.order.ticket_name).toBe('APP · Leo');
    expect(body.order.fulfillments[0]!.pickup_details.recipient).toEqual({
      display_name: 'Leo',
      email_address: 'leo@example.com',
      phone_number: '+18035550199',
    });
    expect(JSON.stringify(body)).not.toContain('guest.invalid');
  });
});
