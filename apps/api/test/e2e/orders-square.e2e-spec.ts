import { createHmac, randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import {
  orderSchema,
  publicMenuSchema,
  publicTenantSchema,
  type MenuItem,
  type Order,
  type PublicMenu,
} from '@ventea/shared';
import request from 'supertest';

import { SquarePaymentExpiryScheduler } from '@/modules/orders/square-payment-expiry.scheduler';
import { PushService } from '@/modules/push/push.service';

import { FAKE_LOCATION_ID, FakeSquareClient, rewardsItem, squareSettings } from './fake-square';
import {
  createApp,
  createRawPrisma,
  createStaffMember,
  loginStaff,
  loginStaffAs,
  registerCustomer,
  seedTenant,
  type TestTenant,
} from './helpers';

const WEBHOOK_KEY = 'whsec-e2e-only';
const WEBHOOK_URL = 'https://api.example.test/api/webhooks/square';

describe('Pedidos de la app pagados con Square (TASK-038)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let other: TestTenant;
  let square: FakeSquareClient;
  let menu: PublicMenu;
  let notify: jest.Spied<PushService['notifyOrderStatus']>;

  const http = () => request(app.getHttpServer());

  function item(name: string): MenuItem {
    const found = menu.categories.flatMap((c) => c.items).find((i) => i.name === name);
    if (!found) throw new Error(`No está "${name}" en el menú`);
    return found;
  }

  function option(menuItem: MenuItem, group: string, name: string): string {
    const found = menuItem.modifierGroups
      .find((g) => g.name === group)
      ?.options.find((o) => o.name === name);
    if (!found) throw new Error(`No está "${group}/${name}" en ${menuItem.name}`);
    return found.id;
  }

  /** 10 alitas (+4,00) con picante, salsa y empanizado: 8,95 + 4,00 = 12,95. */
  function wingsLine() {
    const wings = item('Wings');
    return {
      menuItemId: wings.id,
      quantity: 1,
      selectedOptionIds: [
        option(wings, 'Size', '10 Pieces'),
        option(wings, 'Heat Level Choice', 'Mild'),
        option(wings, 'Wings sauce', 'BBQ'),
        option(wings, 'Breading', 'Breaded'),
      ],
    };
  }

  function placeOrder(token: string, body: Record<string, unknown> = {}, key?: string) {
    const req = http()
      .post('/api/orders')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${token}`);
    if (key) req.set('Idempotency-Key', key);
    return req.send({
      locationId: tenant.locationId,
      fulfillmentType: 'pickup',
      lines: [wingsLine()],
      ...body,
    });
  }

  function customerCall(method: 'get' | 'post', path: string, token: string) {
    return http()
      [method](path)
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${token}`);
  }

  async function squareOrderOf(orderId: string): Promise<{ id: string; linkId: string }> {
    const row = await prisma.order.findFirstOrThrow({
      where: { tenantId: tenant.id, id: orderId },
    });
    return { id: row.squareOrderId!, linkId: row.squarePaymentLinkId! };
  }

  function webhook(event: Record<string, unknown>, signatureKey = WEBHOOK_KEY) {
    const body = JSON.stringify(event);
    const signature = createHmac('sha256', signatureKey)
      .update(WEBHOOK_URL)
      .update(body)
      .digest('base64');
    return http()
      .post('/api/webhooks/square')
      .set('Content-Type', 'application/json')
      .set('x-square-hmacsha256-signature', signature)
      .send(body);
  }

  const paymentEvent = (squareOrderId: string) => ({
    event_id: randomUUID(),
    type: 'payment.updated',
    data: {
      type: 'payment',
      id: `PAY_${squareOrderId}`,
      object: { payment: { order_id: squareOrderId } },
    },
  });

  const fulfillmentEvent = (squareOrderId: string) => ({
    event_id: randomUUID(),
    type: 'order.fulfillment.updated',
    data: {
      type: 'order_fulfillment_updated',
      id: squareOrderId,
      object: { order_fulfillment_updated: { order_id: squareOrderId } },
    },
  });

  async function balanceOf(token: string): Promise<number> {
    const response = await customerCall('get', '/api/rewards/balance', token).expect(200);
    return (response.body as { balance: number }).balance;
  }

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'square-pay', { redemptionValueCents: 10 });
    other = await seedTenant(prisma, 'square-pay-otro');
    await prisma.tenant.update({ where: { id: tenant.id }, data: { currency: 'USD' } });
    square = new FakeSquareClient();
    square.taxBps = 1050; // SC: 8 % + 2,5 % aditivos
    // TASK-052: con Square conectado los puntos salen solo del ítem «App Rewards» (los mismos
    // valores que el programa sembrado: 50 de registro, 1 por $1, punto a $0.10, mínimo 5).
    square.objects.push(
      rewardsItem({ signup: 5000, perDollar: 100, pointValue: 10, minRedeem: 500 }),
    );
    app = await createApp({
      square: {
        client: square,
        settings: squareSettings({
          SQUARE_ACCESS_TOKEN: 'test-token',
          SQUARE_LOCATION_ID: FAKE_LOCATION_ID,
          SQUARE_TENANT_SLUG: tenant.slug,
          SQUARE_SYNC_INTERVAL_MIN: '0',
          SQUARE_WEBHOOK_SIGNATURE_KEY: WEBHOOK_KEY,
          SQUARE_WEBHOOK_URL: WEBHOOK_URL,
          SQUARE_PAYMENT_EXPIRY_ENABLED: 'false',
          PUBLIC_API_URL: 'https://api.example.test',
          APP_URL_SCHEME: 'com.carolinahotchicken.app',
        }),
      },
    });
    const owner = await loginStaff(app, tenant);
    await http()
      .post('/api/staff/square/sync')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const response = await http().get('/api/menu').set('X-Tenant-Slug', tenant.slug).expect(200);
    menu = publicMenuSchema.parse(response.body);
    notify = jest.spyOn(app.get(PushService), 'notifyOrderStatus');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('GET /api/tenant anuncia el cobro con Square solo para la marca configurada', async () => {
    const mine = await http().get('/api/tenant').set('X-Tenant-Slug', tenant.slug).expect(200);
    expect(publicTenantSchema.parse(mine.body).onlinePayment).toBe('square');
    const theirs = await http().get('/api/tenant').set('X-Tenant-Slug', other.slug).expect(200);
    expect(publicTenantSchema.parse(theirs.body).onlinePayment).toBeNull();
  });

  describe('CA1 — pedido → pending_payment con link; refresh con pago → confirmed/paid', () => {
    let token: string;
    let order: Order;
    const key = `square-${randomUUID()}`;

    beforeAll(async () => {
      token = (await registerCustomer(app, tenant.slug)).accessToken;
    });

    it('crea la orden y el link de Square; total = el de Square (con impuesto)', async () => {
      const response = await placeOrder(token, {}, key).expect(201);
      order = orderSchema.parse(response.body);
      expect(order).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'pending',
        subtotalCents: 1295,
        taxCents: 136, // 10,5 % de 12,95
        totalCents: 1431,
        payment: {
          provider: 'square',
          checkoutUrl: expect.stringMatching(/^https:\/\/square\.link\//),
        },
      });
      expect(order.payment!.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);

      const body = square.linkBodies.at(-1) as {
        idempotency_key: string;
        order: Record<string, unknown> & { line_items: { catalog_object_id: string }[] };
        checkout_options: { redirect_url: string };
      };
      expect(body.idempotency_key).toBe(`app-link-${order.id}`);
      expect(body.order).toMatchObject({
        location_id: FAKE_LOCATION_ID,
        reference_id: `app-${order.id}`,
        ticket_name: 'APP · Ana Pérez',
        fulfillments: [{ type: 'PICKUP' }],
      });
      // La variación cobrada es la del tamaño elegido.
      const tenPieces = square
        .item('Wings')
        .item_data!.variations!.find((v) => v.item_variation_data?.name === '10 Pieces')!;
      expect(body.order.line_items[0]!.catalog_object_id).toBe(tenPieces.id);
      expect(body.checkout_options.redirect_url).toBe(
        `https://api.example.test/api/payments/square/return?order=${order.id}`,
      );
    });

    it('reintento con la misma Idempotency-Key: mismo pedido y mismo link, sin duplicar', async () => {
      const links = square.linkBodies.length;
      const response = await placeOrder(token, {}, key).expect(200);
      expect(orderSchema.parse(response.body)).toMatchObject({
        id: order.id,
        payment: { checkoutUrl: order.payment!.checkoutUrl },
      });
      expect(square.linkBodies).toHaveLength(links);
    });

    it('GET del pedido y la lista incluyen checkoutUrl mientras espera el pago', async () => {
      const one = await customerCall('get', `/api/orders/${order.id}`, token).expect(200);
      expect(orderSchema.parse(one.body).payment?.checkoutUrl).toBe(order.payment!.checkoutUrl);
      const list = await customerCall('get', '/api/orders', token).expect(200);
      const listed = (list.body as Order[]).find((o) => o.id === order.id);
      expect(listed?.payment?.checkoutUrl).toBe(order.payment!.checkoutUrl);
    });

    it('refresh sin pagar no cambia nada; pagado → confirmed + paid (idempotente)', async () => {
      const before = await customerCall(
        'post',
        `/api/orders/${order.id}/payment/refresh`,
        token,
      ).expect(200);
      expect(orderSchema.parse(before.body).status).toBe('pending_payment');

      square.pay((await squareOrderOf(order.id)).id);
      for (let i = 0; i < 2; i++) {
        const after = await customerCall(
          'post',
          `/api/orders/${order.id}/payment/refresh`,
          token,
        ).expect(200);
        expect(orderSchema.parse(after.body)).toMatchObject({
          status: 'confirmed',
          paymentStatus: 'paid',
          payment: { provider: 'square', checkoutUrl: null },
        });
      }
    });

    it('refresh de un pedido ajeno → 404', async () => {
      const stranger = (await registerCustomer(app, tenant.slug)).accessToken;
      await customerCall('post', `/api/orders/${order.id}/payment/refresh`, stranger).expect(404);
    });
  });

  it('TASK-047: pedido de invitado → link con Apple/Google Pay y su email de contacto', async () => {
    const session = await http()
      .post('/api/auth/guest')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ firstName: 'Leo', email: 'leo.guest@example.com', phone: '803-555-0199' })
      .expect(201);
    const token = (session.body as { accessToken: string }).accessToken;
    const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
    expect(order.status).toBe('pending_payment');

    const body = square.linkBodies.at(-1) as {
      idempotency_key: string;
      order: { fulfillments: { pickup_details: { recipient: unknown } }[] };
      checkout_options: Record<string, unknown>;
    };
    expect(body.idempotency_key).toBe(`app-link-${order.id}`);
    expect(body.checkout_options.accepted_payment_methods).toEqual({
      apple_pay: true,
      google_pay: true,
    });
    expect(body.order.fulfillments[0]!.pickup_details.recipient).toEqual({
      display_name: 'Leo',
      email_address: 'leo.guest@example.com',
      phone_number: '+18035550199',
    });
  });

  describe('CA2 — webhook firmado', () => {
    let token: string;
    let order: Order;
    let squareOrderId: string;

    beforeAll(async () => {
      token = (await registerCustomer(app, tenant.slug)).accessToken;
      order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      squareOrderId = (await squareOrderOf(order.id)).id;
    });

    it('firma inválida → 401 sin tocar el pedido', async () => {
      square.pay(squareOrderId);
      await webhook(paymentEvent(squareOrderId), 'otra-clave').expect(401);
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row.status).toBe('pending_payment');
    });

    it('payment.updated marca pagado; el mismo event_id no se re-procesa', async () => {
      const event = paymentEvent(squareOrderId);
      const first = await webhook(event).expect(200);
      expect(first.body).toEqual({ ok: true, reason: 'paid' });
      const again = await webhook(event).expect(200);
      expect(again.body).toEqual({ ok: true, reason: 'duplicate' });
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
      expect(row.placedAt).not.toBeNull();
    });

    it('PREPARED en el POS → ready (con push); COMPLETED → completed con puntos', async () => {
      notify.mockClear();
      square.setFulfillmentState(squareOrderId, 'PREPARED');
      const ready = await webhook(fulfillmentEvent(squareOrderId)).expect(200);
      expect(ready.body.reason).toBe('kitchen_ready');
      expect(notify).toHaveBeenCalledWith(tenant.id, order.id, 'ready');

      square.setFulfillmentState(squareOrderId, 'COMPLETED');
      await webhook(fulfillmentEvent(squareOrderId)).expect(200);
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row.status).toBe('completed');
      // Puntos sobre subtotal − descuento (12,95), sin el impuesto de Square: 12, no 14.
      expect(row.pointsEarned).toBe(12);
    });

    it('órdenes que no son de la app se ignoran; catalog.version.updated dispara sync', async () => {
      const foreign = await webhook(paymentEvent('SQ_ORDER_DEL_POS')).expect(200);
      expect(foreign.body.reason).toBe('not_app_order');
      const catalog = await webhook({
        event_id: randomUUID(),
        type: 'catalog.version.updated',
        data: {
          type: 'catalog_version',
          object: { catalog_version: { updated_at: new Date().toISOString() } },
        },
      }).expect(200);
      expect(catalog.body.reason).toBe('sync_triggered');
    });
  });

  describe('CA3 — vencimiento y cancelación', () => {
    let token: string;
    const expiry = () => app.get(SquarePaymentExpiryScheduler);
    const expire = (orderId: string) =>
      prisma.order.updateMany({
        where: { tenantId: tenant.id, id: orderId },
        data: { paymentExpiresAt: new Date(Date.now() - 60_000) },
      });

    beforeAll(async () => {
      token = (await registerCustomer(app, tenant.slug)).accessToken;
    });

    it('vencido sin pagar → cancelled, puntos devueltos y link borrado', async () => {
      const before = await balanceOf(token);
      const order = orderSchema.parse(
        (await placeOrder(token, { redeemRewardPoints: 10 }).expect(201)).body,
      );
      expect(order.discountCents).toBe(100);
      expect(await balanceOf(token)).toBe(before - 10);
      await expire(order.id);
      expect(await expiry().runOnce()).toBeGreaterThanOrEqual(1);
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row.status).toBe('cancelled');
      expect(await balanceOf(token)).toBe(before);
      expect(square.links.get((await squareOrderOf(order.id)).linkId)?.deleted).toBe(true);
    });

    it('vencido pero pagado en Square → nunca se cancela: confirmed', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      square.pay((await squareOrderOf(order.id)).id);
      await expire(order.id);
      await expiry().runOnce();
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    });

    it('el cliente cancela un pending_payment: link borrado y puntos devueltos', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      const response = await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(
        200,
      );
      expect(orderSchema.parse(response.body).status).toBe('cancelled');
      expect(square.links.get((await squareOrderOf(order.id)).linkId)?.deleted).toBe(true);
    });

    it('cancelar un pedido que Square ya cobró → 409 ORDER_ALREADY_PAID y queda confirmed', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      square.pay((await squareOrderOf(order.id)).id);
      const response = await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(
        409,
      );
      expect(response.body).toMatchObject({ statusCode: 409, code: 'ORDER_ALREADY_PAID' });
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    });

    it('pago que llega por webhook a un pedido ya cancelado: no se reabre, queda marcado para reembolso', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(200);
      const squareOrderId = (await squareOrderOf(order.id)).id;
      square.pay(squareOrderId);
      const response = await webhook(paymentEvent(squareOrderId)).expect(200);
      expect(response.body.reason).toBe('paid_after_cancel');
      const row = await prisma.order.findFirstOrThrow({
        where: { tenantId: tenant.id, id: order.id },
      });
      expect(row).toMatchObject({ status: 'cancelled', paymentStatus: 'paid' });
    });
  });

  describe('CA4 — total distinto o Square caído: sin pedido colgado', () => {
    let token: string;

    beforeAll(async () => {
      token = (await registerCustomer(app, tenant.slug)).accessToken;
    });

    async function customerOrders(): Promise<number> {
      const response = await customerCall('get', '/api/orders', token).expect(200);
      return (response.body as Order[]).length;
    }

    it('precio distinto en Square → 409 MENU_CHANGED, sin pedido, sin link y puntos intactos', async () => {
      const balance = await balanceOf(token);
      const links = square.linkBodies.length;
      square.priceDriftCents = 100;
      try {
        const response = await placeOrder(
          token,
          { redeemRewardPoints: 10 },
          `mc-${randomUUID()}`,
        ).expect(409);
        expect(response.body).toMatchObject({ statusCode: 409, code: 'MENU_CHANGED' });
      } finally {
        square.priceDriftCents = 0;
      }
      expect(await customerOrders()).toBe(0);
      expect(square.linkBodies).toHaveLength(links);
      expect(await balanceOf(token)).toBe(balance);
    });

    it('Square caído → 502 PAYMENT_PROVIDER_UNAVAILABLE sin pedido; la misma clave funciona después', async () => {
      const key = `down-${randomUUID()}`;
      square.failing.add('createPaymentLink');
      try {
        const response = await placeOrder(token, {}, key).expect(502);
        expect(response.body).toMatchObject({
          statusCode: 502,
          code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        });
      } finally {
        square.failing.delete('createPaymentLink');
      }
      expect(await customerOrders()).toBe(0);
      const retry = await placeOrder(token, {}, key).expect(201);
      expect(orderSchema.parse(retry.body).status).toBe('pending_payment');
    });
  });

  describe('review ronda 1 — cobrado nunca se cancela; link vivo no se cancela', () => {
    let token: string;
    const expiry = () => app.get(SquarePaymentExpiryScheduler);
    const rowOf = (orderId: string) =>
      prisma.order.findFirstOrThrow({ where: { tenantId: tenant.id, id: orderId } });

    beforeAll(async () => {
      token = (await registerCustomer(app, tenant.slug)).accessToken;
    });

    async function paidOrder(): Promise<{ order: Order; squareOrderId: string }> {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      const squareOrderId = (await squareOrderOf(order.id)).id;
      square.pay(squareOrderId);
      await customerCall('post', `/api/orders/${order.id}/payment/refresh`, token).expect(200);
      return { order, squareOrderId };
    }

    it('cancelar un confirmed pagado por Square → 409 ORDER_ALREADY_PAID y nada cambia', async () => {
      const { order } = await paidOrder();
      const before = await rowOf(order.id);
      const response = await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(
        409,
      );
      expect(response.body).toMatchObject({ statusCode: 409, code: 'ORDER_ALREADY_PAID' });
      expect(await rowOf(order.id)).toEqual(before);
    });

    it('cancel con Square sin poder borrar el link → 502 y sigue pending_payment', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      square.failing.add('deletePaymentLink');
      try {
        const response = await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(
          502,
        );
        expect(response.body).toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
      } finally {
        square.failing.delete('deletePaymentLink');
      }
      expect((await rowOf(order.id)).status).toBe('pending_payment');
    });

    it('link sin borrar pero Square ya cobró: cancel → 409 ORDER_ALREADY_PAID; vencimiento → confirmed', async () => {
      const first = orderSchema.parse((await placeOrder(token).expect(201)).body);
      const second = orderSchema.parse((await placeOrder(token).expect(201)).body);
      square.pay((await squareOrderOf(first.id)).id);
      square.pay((await squareOrderOf(second.id)).id);
      const now = new Date();
      await prisma.order.updateMany({
        where: { tenantId: tenant.id, id: second.id },
        data: { paymentExpiresAt: new Date(now.getTime() - 60_000) },
      });
      square.failing.add('deletePaymentLink');
      try {
        const response = await customerCall('post', `/api/orders/${first.id}/cancel`, token).expect(
          409,
        );
        expect(response.body).toMatchObject({ code: 'ORDER_ALREADY_PAID' });
        await expiry().runOnce(now);
      } finally {
        square.failing.delete('deletePaymentLink');
      }
      expect(await rowOf(first.id)).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
      expect(await rowOf(second.id)).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    });

    it('link borrado pero Square no responde al consultar el pago: 502 y sin link muerto', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      square.failing.add('retrieveOrder');
      try {
        await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(502);
      } finally {
        square.failing.delete('retrieveOrder');
      }
      const row = await rowOf(order.id);
      expect(row.status).toBe('pending_payment');
      expect(row.squareCheckoutUrl).toBeNull();
      const read = await customerCall('get', `/api/orders/${order.id}`, token).expect(200);
      expect(orderSchema.parse(read.body).payment?.checkoutUrl).toBeNull();
    });

    it('staff marca reembolsado: cancelled + paid → refunded; un webhook repetido no lo vuelve a paid', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(200);
      const squareOrderId = (await squareOrderOf(order.id)).id;
      square.pay(squareOrderId);
      await webhook(paymentEvent(squareOrderId)).expect(200);
      expect((await rowOf(order.id)).paymentStatus).toBe('paid');

      const owner = await loginStaff(app, tenant);
      const staffPost = (id: string) =>
        http()
          .post(`/api/staff/orders/${id}/refunded`)
          .set('X-Tenant-Slug', tenant.slug)
          .set('Authorization', `Bearer ${owner.accessToken}`);
      const marked = await staffPost(order.id).expect(200);
      expect(marked.body).toMatchObject({ status: 'cancelled', paymentStatus: 'refunded' });
      const row = await rowOf(order.id);
      expect(row.refundedAt).not.toBeNull();
      expect(row.refundedByStaffId).toBe(owner.staff.id);
      await staffPost(order.id).expect(409);
      await staffPost(randomUUID()).expect(404);

      await webhook(paymentEvent(squareOrderId)).expect(200);
      expect((await rowOf(order.id)).paymentStatus).toBe('refunded');
    });

    it('marcar reembolsado: solo owner/manager de la marca y solo cobros de Square', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      await customerCall('post', `/api/orders/${order.id}/cancel`, token).expect(200);
      await prisma.order.updateMany({
        where: { tenantId: tenant.id, id: order.id },
        data: { paymentStatus: 'paid' },
      });
      const post = (slug: string, bearer: string) =>
        http()
          .post(`/api/staff/orders/${order.id}/refunded`)
          .set('X-Tenant-Slug', slug)
          .set('Authorization', `Bearer ${bearer}`);

      // Cliente: no es staff.
      const asCustomer = await post(tenant.slug, token);
      expect([401, 403]).toContain(asCustomer.status);
      // Rol staff (mostrador): 403.
      const staffToken = await loginStaffAs(
        app,
        tenant,
        await createStaffMember(prisma, tenant, 'staff'),
      );
      await post(tenant.slug, staffToken).expect(403);
      // Owner de otra marca: el pedido no existe para él.
      const otherOwner = await loginStaff(app, other);
      await post(other.slug, otherOwner.accessToken).expect(404);
      // Manager sí puede; pero un cobro que no es de Square no se marca.
      const manager = await loginStaffAs(
        app,
        tenant,
        await createStaffMember(prisma, tenant, 'manager'),
      );
      await prisma.order.updateMany({
        where: { tenantId: tenant.id, id: order.id },
        data: { paymentProvider: null },
      });
      await post(tenant.slug, manager).expect(409);
      await prisma.order.updateMany({
        where: { tenantId: tenant.id, id: order.id },
        data: { paymentProvider: 'square' },
      });
      await post(tenant.slug, manager).expect(200);
      expect((await rowOf(order.id)).paymentStatus).toBe('refunded');
    });

    it('vencimiento sin poder borrar el link: no cancela y lo reintenta más tarde', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      const now = new Date();
      await prisma.order.updateMany({
        where: { tenantId: tenant.id, id: order.id },
        data: { paymentExpiresAt: new Date(now.getTime() - 60_000) },
      });
      square.failing.add('deletePaymentLink');
      try {
        await expiry().runOnce(now);
      } finally {
        square.failing.delete('deletePaymentLink');
      }
      const row = await rowOf(order.id);
      expect(row.status).toBe('pending_payment');
      expect(row.paymentExpiresAt!.getTime()).toBeGreaterThan(now.getTime());
      // Cuando Square vuelve, la vuelta siguiente sí lo cancela.
      await expiry().runOnce(new Date(row.paymentExpiresAt!.getTime() + 1000));
      expect((await rowOf(order.id)).status).toBe('cancelled');
    });

    it('pago con propina: cuenta total_money del pago', async () => {
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      const squareOrderId = (await squareOrderOf(order.id)).id;
      square.pay(squareOrderId, order.totalCents + 200, 'COMPLETED', 200);
      const response = await customerCall(
        'post',
        `/api/orders/${order.id}/payment/refresh`,
        token,
      ).expect(200);
      expect(orderSchema.parse(response.body).paymentStatus).toBe('paid');
    });

    it('order.updated con la orden CANCELED en el POS → cancelled (queda para reembolso)', async () => {
      const { order, squareOrderId } = await paidOrder();
      square.setFulfillmentState(squareOrderId, 'CANCELED');
      const response = await webhook({
        event_id: randomUUID(),
        type: 'order.updated',
        data: {
          type: 'order_updated',
          id: squareOrderId,
          object: { order_updated: { order_id: squareOrderId } },
        },
      }).expect(200);
      expect(response.body.reason).toBe('kitchen_cancelled');
      expect(await rowOf(order.id)).toMatchObject({ status: 'cancelled', paymentStatus: 'paid' });
    });

    it('order.updated de una orden pagada y abierta no adelanta la cocina', async () => {
      const { order, squareOrderId } = await paidOrder();
      const response = await webhook({
        event_id: randomUUID(),
        type: 'order.updated',
        data: { type: 'order_updated', object: { order_updated: { order_id: squareOrderId } } },
      }).expect(200);
      expect(response.body.reason).toBe('paid');
      expect((await rowOf(order.id)).status).toBe('confirmed');
    });
  });

  describe('rate limit (security review)', () => {
    async function withLimit(env: string, value: string, fn: () => Promise<void>) {
      const previous = process.env[env];
      process.env[env] = value;
      try {
        await fn();
      } finally {
        process.env[env] = previous;
      }
    }

    it('POST /api/orders: por cliente; el que pasa el tope → 429', async () => {
      const token = (await registerCustomer(app, tenant.slug)).accessToken;
      const other = (await registerCustomer(app, tenant.slug)).accessToken;
      await withLimit('ORDERS_RATE_LIMIT_PER_MINUTE', '2', async () => {
        await placeOrder(token).expect(201);
        await placeOrder(token).expect(201);
        await placeOrder(token).expect(429);
        await placeOrder(other).expect(201);
      });
    });

    it('refresh: por cliente → 429', async () => {
      const token = (await registerCustomer(app, tenant.slug)).accessToken;
      const order = orderSchema.parse((await placeOrder(token).expect(201)).body);
      await withLimit('ORDERS_REFRESH_RATE_LIMIT_PER_MINUTE', '1', async () => {
        await customerCall('post', `/api/orders/${order.id}/payment/refresh`, token).expect(200);
        await customerCall('post', `/api/orders/${order.id}/payment/refresh`, token).expect(429);
      });
    });

    it('webhook: por IP → 429 (con firma válida o inválida)', async () => {
      // Un llamado con cupo amplio deja al menos un intento en la ventana del minuto.
      await webhook(paymentEvent('SQ_X')).expect(200);
      await withLimit('SQUARE_WEBHOOK_RATE_LIMIT_PER_MINUTE', '1', async () => {
        await webhook(paymentEvent('SQ_X')).expect(429);
        await webhook(paymentEvent('SQ_X'), 'otra-clave').expect(429);
      });
    });
  });

  describe('página de regreso', () => {
    it('botón al esquema de la app con el id validado', async () => {
      const id = randomUUID();
      const response = await http()
        .get(`/api/payments/square/return?order=${id.toUpperCase()}`)
        .expect(200);
      expect(response.headers['content-type']).toMatch(/text\/html/);
      expect(response.text).toContain(`href="com.carolinahotchicken.app://orders/${id}"`);
      // Texto neutro: la página no sabe si el pago salió.
      expect(response.text).toContain('Return to the app to see your payment status');
      expect(response.text).not.toContain('Payment received');
      expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    });

    it('id inválido → 400 sin reflejar nada', async () => {
      const response = await http()
        .get('/api/payments/square/return?order=%3Cscript%3Ealert(1)%3C/script%3E')
        .expect(400);
      expect(response.text).not.toContain('<script>');
      expect(response.text).not.toContain('orders/');
    });
  });
});
