import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import {
  customerAuthResponseSchema,
  customerSchema,
  orderSchema,
  publicMenuSchema,
  type CustomerAuthResponse,
  type Order,
} from '@ventea/shared';
import request from 'supertest';

import {
  createApp,
  createRawPrisma,
  importCarolinaMenu,
  loginStaff,
  registerCustomer,
  seedTenant,
  type TestTenant,
} from './helpers';

describe('Checkout como invitado (TASK-047)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let staffToken: string;
  let line: { menuItemId: string; quantity: number; selectedOptionIds: string[] };

  const http = () => request(app.getHttpServer());

  function guest(body: Record<string, unknown>, slug = tenant.slug) {
    return http().post('/api/auth/guest').set('X-Tenant-Slug', slug).send(body);
  }

  async function newGuest(email: string): Promise<CustomerAuthResponse> {
    const response = await guest({ firstName: 'Leo', email, phone: '+1 803 555 0199' }).expect(201);
    return customerAuthResponseSchema.parse(response.body);
  }

  function as(token: string) {
    const call = (method: 'get' | 'post' | 'delete', path: string) =>
      http()
        [method](path)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${token}`);
    return {
      get: (path: string) => call('get', path),
      post: (path: string) => call('post', path),
      delete: (path: string) => call('delete', path),
    };
  }

  async function placeOrder(token: string): Promise<Order> {
    const response = await as(token)
      .post('/api/orders')
      .send({ locationId: tenant.locationId, fulfillmentType: 'pickup', lines: [line] })
      .expect(201);
    return orderSchema.parse(response.body);
  }

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'guest', { signupBonusPoints: 50 });
    await importCarolinaMenu(prisma, tenant.slug, { keepRewardProgram: true });
    app = await createApp();

    const menu = publicMenuSchema.parse(
      (await http().get('/api/menu').set('X-Tenant-Slug', tenant.slug).expect(200)).body,
    );
    const sandwich = menu.categories
      .flatMap((c) => c.items)
      .find((i) => i.name === 'Reaper Tender Sandwich')!;
    const hot = sandwich.modifierGroups[0]!.options.find((o) => o.name === 'Hot')!;
    line = { menuItemId: sandwich.id, quantity: 1, selectedOptionIds: [hot.id] };
    staffToken = (await loginStaff(app, tenant)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('crea una sesión de invitado con la forma del login; /me lo marca y muestra su email', async () => {
    const response = await guest({
      firstName: ' Leo ',
      email: '  Leo.Guest@Example.COM ',
      phone: '+1 803 555 0199',
    }).expect(201);
    const body = customerAuthResponseSchema.parse(response.body);
    expect(body.customer).toMatchObject({
      email: 'leo.guest@example.com',
      firstName: 'Leo',
      lastName: null,
      phone: '+1 803 555 0199',
      isGuest: true,
    });
    expect(JSON.stringify(response.body)).not.toContain('guest.invalid');

    const me = customerSchema.parse((await as(body.accessToken).get('/api/me').expect(200)).body);
    expect(me).toEqual(body.customer);

    // El email guardado es interno; el real queda como contacto. Sin contraseña.
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: body.customer.id } });
    expect(row).toMatchObject({
      isGuest: true,
      contactEmail: 'leo.guest@example.com',
      passwordHash: null,
    });
    expect(row.email).toMatch(/^guest-[0-9a-f-]{36}@guest\.invalid$/);

    // El refresh funciona igual que con una cuenta.
    await http()
      .post('/api/auth/refresh')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ refreshToken: body.refreshToken })
      .expect(200);
  });

  it('valida el cuerpo: nombre y email obligatorios', async () => {
    await guest({ email: 'sin-nombre@example.com' }).expect(400);
    await guest({ firstName: 'Leo', email: 'no-es-email' }).expect(400);
  });

  it('email de una cuenta de la marca → 409 ACCOUNT_EXISTS; en otra marca no cuenta', async () => {
    const email = 'cuenta-real@example.com';
    await registerCustomer(app, tenant.slug, { email });

    const conflict = await guest({ firstName: 'Leo', email: 'CUENTA-REAL@example.com' }).expect(
      409,
    );
    expect(conflict.body).toMatchObject({
      code: 'ACCOUNT_EXISTS',
      message: 'Ya existe una cuenta con ese email',
    });

    const other = await seedTenant(prisma, 'guest-otro');
    await guest({ firstName: 'Leo', email }, other.slug).expect(201);
  });

  it('dos invitados con el mismo email son clientes distintos: ninguno ve pedidos del otro', async () => {
    const email = 'mismo@example.com';
    const first = await newGuest(email);
    const second = await newGuest(email);
    expect(second.customer.id).not.toBe(first.customer.id);

    const order = await placeOrder(first.accessToken);
    expect(order.status).toBe('confirmed');

    const mine = (await as(first.accessToken).get('/api/orders').expect(200)).body as Order[];
    expect(mine.map((o) => o.id)).toEqual([order.id]);

    const theirs = (await as(second.accessToken).get('/api/orders').expect(200)).body as Order[];
    expect(theirs).toEqual([]);
    await as(second.accessToken).get(`/api/orders/${order.id}`).expect(404);
    await as(second.accessToken).post(`/api/orders/${order.id}/cancel`).expect(404);
  });

  it('una cuenta creada después con el email del invitado no ve sus pedidos', async () => {
    const email = 'despues@example.com';
    const guestSession = await newGuest(email);
    const order = await placeOrder(guestSession.accessToken);

    const account = await registerCustomer(app, tenant.slug, { email });
    expect(account.customer.isGuest).toBe(false);
    const list = (await as(account.accessToken).get('/api/orders').expect(200)).body as Order[];
    expect(list).toEqual([]);
    await as(account.accessToken).get(`/api/orders/${order.id}`).expect(404);

    // Y ya no se puede pedir como invitado con ese email.
    await guest({ firstName: 'Leo', email }).expect(409);
  });

  it('invitado sin puntos: sin bono, sin acumular al completar y fuera del panel de puntos', async () => {
    const session = await newGuest('sin-puntos@example.com');
    const order = await placeOrder(session.accessToken);

    for (const status of ['preparing', 'ready', 'completed']) {
      await http()
        .patch(`/api/staff/orders/${order.id}/status`)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ status })
        .expect(200);
    }
    const done = orderSchema.parse(
      (await as(session.accessToken).get(`/api/orders/${order.id}`).expect(200)).body,
    );
    expect(done).toMatchObject({ status: 'completed', pointsEarned: 0 });

    const balance = await as(session.accessToken).get('/api/rewards/balance').expect(200);
    expect(balance.body).toMatchObject({ balance: 0, lifetimeEarned: 0 });

    const staff = (path: string) =>
      http()
        .get(path)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${staffToken}`);
    const page = (await staff('/api/staff/rewards/customers?q=Leo').expect(200)).body as {
      items: { id: string }[];
    };
    expect(page.items.map((c) => c.id)).not.toContain(session.customer.id);
    await staff(`/api/staff/rewards/customers/${session.customer.id}`).expect(404);
  });

  it('el invitado puede borrar su sesión/cuenta (App Store 5.1.1(v))', async () => {
    const session = await newGuest('borrar@example.com');
    await as(session.accessToken).delete('/api/me').expect(204);
    expect(await prisma.customer.count({ where: { id: session.customer.id } })).toBe(0);
  });

  it('rate limit por IP → 429', async () => {
    const previous = process.env.AUTH_GUEST_RATE_LIMIT_PER_HOUR;
    process.env.AUTH_GUEST_RATE_LIMIT_PER_HOUR = '1';
    try {
      // Esta suite ya pasó el tope de 1 en la ventana de la hora.
      await guest({ firstName: 'Leo', email: 'tope@example.com' }).expect(429);
    } finally {
      process.env.AUTH_GUEST_RATE_LIMIT_PER_HOUR = previous;
    }
  });
});
