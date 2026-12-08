import type { INestApplication } from '@nestjs/common';
import type { OrderStatus, PrismaClient } from '@prisma/client';
import request from 'supertest';

import {
  createApp,
  createRawPrisma,
  CUSTOMER_PASSWORD,
  registerCustomer,
  seedTenant,
  type TestTenant,
} from './helpers';

/** Pedidos en curso: los que el borrado no puede dejar sin cliente. */
const ACTIVE: OrderStatus[] = ['pending_payment', 'confirmed', 'preparing', 'ready'];

/** Borrado de cuenta desde la app (App Store 5.1.1(v)). */
describe('DELETE /api/me', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let other: TestTenant;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'delete-me');
    other = await seedTenant(prisma, 'delete-me-other');
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  function addOrder(customerId: string, status: 'completed' | 'preparing', code: string) {
    return prisma.order.create({
      data: {
        tenantId: tenant.id,
        locationId: tenant.locationId,
        customerId,
        code,
        status,
        fulfillmentType: 'pickup',
        totalCents: 1000,
        customerNotes: 'Soy Ana, llamar al 9999-0000',
      },
    });
  }

  it('borra la cuenta, sus puntos y dispositivos; el pedido queda sin cliente', async () => {
    const email = 'borrar@example.com';
    const auth = await registerCustomer(app, tenant.slug, { email });
    const customerId = auth.customer.id;
    const order = await addOrder(customerId, 'completed', 'DEL-1');
    const line = await prisma.orderLine.create({
      data: {
        tenantId: tenant.id,
        orderId: order.id,
        nameSnapshot: 'Combo',
        quantity: 1,
        unitPriceCents: 1000,
        totalCents: 1000,
        notes: 'Para Ana, sin cebolla',
      },
    });
    await prisma.device.create({
      data: { tenantId: tenant.id, customerId, platform: 'ios', pushToken: 'token-borrar' },
    });
    const twin = await registerCustomer(app, other.slug, { email });

    await http()
      .delete('/api/me')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(204);

    expect(await prisma.customer.count({ where: { id: customerId } })).toBe(0);
    expect(await prisma.device.count({ where: { customerId } })).toBe(0);
    expect(await prisma.rewardLedgerEntry.count({ where: { customerId } })).toBe(0);
    const kept = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(kept.customerId).toBeNull();
    // Texto libre del cliente: puede traer datos personales, no queda en el pedido anónimo.
    expect(kept.customerNotes).toBeNull();
    expect((await prisma.orderLine.findUniqueOrThrow({ where: { id: line.id } })).notes).toBeNull();
    // La cuenta con el mismo email en otra marca no se toca.
    expect(await prisma.customer.count({ where: { id: twin.customer.id } })).toBe(1);

    // La sesión deja de servir y el email queda libre para registrarse de nuevo.
    await http()
      .post('/api/auth/refresh')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ refreshToken: auth.refreshToken })
      .expect(401);
    await http()
      .post('/api/auth/login')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ email, password: CUSTOMER_PASSWORD })
      .expect(401);
    await registerCustomer(app, tenant.slug, { email });
  });

  it('un segundo borrado con el token viejo responde 204 (idempotente)', async () => {
    const auth = await registerCustomer(app, tenant.slug);
    const del = () =>
      http()
        .delete('/api/me')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${auth.accessToken}`);
    await del().expect(204);
    await del().expect(204);
  });

  it('con un pedido en curso responde 409 y no borra nada', async () => {
    const auth = await registerCustomer(app, tenant.slug);
    await addOrder(auth.customer.id, 'preparing', 'DEL-2');

    await http()
      .delete('/api/me')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${auth.accessToken}`)
      .expect(409);

    expect(await prisma.customer.count({ where: { id: auth.customer.id } })).toBe(1);
  });

  it('sin sesión responde 401', async () => {
    await http().delete('/api/me').set('X-Tenant-Slug', tenant.slug).expect(401);
  });

  it('borrado y pedido simultáneos: nunca queda un pedido en curso sin cliente', async () => {
    // Marca propia: cualquier pedido en curso sin cliente de esta marca salió de esta prueba.
    const race = await seedTenant(prisma, 'delete-race');
    const category = await prisma.menuCategory.create({ data: { tenantId: race.id, name: 'C' } });
    const menuItem = await prisma.menuItem.create({
      data: { tenantId: race.id, categoryId: category.id, name: 'Tenders', basePriceCents: 1000 },
    });

    for (let i = 0; i < 10; i++) {
      const auth = await registerCustomer(app, race.slug);
      const [deletion, order] = await Promise.all([
        http()
          .delete('/api/me')
          .set('X-Tenant-Slug', race.slug)
          .set('Authorization', `Bearer ${auth.accessToken}`),
        http()
          .post('/api/orders')
          .set('X-Tenant-Slug', race.slug)
          .set('Authorization', `Bearer ${auth.accessToken}`)
          .send({
            locationId: race.locationId,
            fulfillmentType: 'pickup',
            lines: [{ menuItemId: menuItem.id, quantity: 1 }],
          }),
      ]);

      // O ganó el borrado (el pedido llega sin cuenta) o ganó el pedido (la cuenta tiene uno en curso).
      expect([
        [204, 401],
        [409, 201],
      ]).toContainEqual([deletion.status, order.status]);
      expect(
        await prisma.order.count({
          where: { tenantId: race.id, customerId: null, status: { in: ACTIVE } },
        }),
      ).toBe(0);
    }
  });
});
