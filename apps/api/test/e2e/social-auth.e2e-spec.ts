import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import {
  customerAuthResponseSchema,
  customerSchema,
  publicTenantSchema,
  type CustomerAuthResponse,
} from '@ventea/shared';
import request from 'supertest';

import {
  APPLE_BUNDLE_ID,
  appleClaims,
  fakeKey,
  FakeJwks,
  GOOGLE_IOS_CLIENT_ID,
  GOOGLE_WEB_CLIENT_ID,
  googleClaims,
  signToken,
  socialSettings,
} from '../fake-idp';
import {
  createApp,
  createRawPrisma,
  registerCustomer,
  seedTenant,
  type TestTenant,
} from './helpers';

const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const APPLE_JWKS = 'https://appleid.apple.com/auth/keys';

describe('Inicio de sesión con Google / Apple (TASK-050)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let otherTenant: TestTenant;
  let offTenant: TestTenant;
  const googleKey = fakeKey('g1');
  const appleKey = fakeKey('a1');
  const strangerKey = fakeKey('g1');

  const http = () => request(app.getHttpServer());
  const social = (
    provider: 'google' | 'apple',
    body: Record<string, unknown>,
    slug = tenant.slug,
  ) => http().post(`/api/auth/${provider}`).set('X-Tenant-Slug', slug).send(body);
  const googleToken = (overrides: Record<string, unknown> = {}) =>
    signToken(googleKey, googleClaims(overrides));
  const appleToken = (overrides: Record<string, unknown> = {}) =>
    signToken(appleKey, appleClaims(overrides));
  const uniqueSub = () => randomUUID().replace(/-/g, '');

  async function signIn(
    provider: 'google' | 'apple',
    body: Record<string, unknown>,
    slug = tenant.slug,
  ): Promise<CustomerAuthResponse> {
    const response = await social(provider, body, slug).expect(200);
    return customerAuthResponseSchema.parse(response.body);
  }

  async function bonusPoints(customerId: string): Promise<number> {
    const entries = await prisma.rewardLedgerEntry.findMany({
      where: { customerId, reason: 'signup_bonus' },
    });
    return entries.reduce((sum, entry) => sum + entry.points, 0);
  }

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'social', { signupBonusPoints: 50 });
    otherTenant = await seedTenant(prisma, 'social-b', { signupBonusPoints: 50 });
    offTenant = await seedTenant(prisma, 'social-off');
    const jwks = new FakeJwks();
    jwks.set(GOOGLE_JWKS, [googleKey]);
    jwks.set(APPLE_JWKS, [appleKey]);
    app = await createApp({
      social: {
        jwks: jwks.fetcher,
        settings: socialSettings({
          GOOGLE_CLIENT_IDS: `${GOOGLE_WEB_CLIENT_ID}, ${GOOGLE_IOS_CLIENT_ID}`,
          APPLE_CLIENT_IDS: APPLE_BUNDLE_ID,
          SOCIAL_LOGIN_TENANT_SLUGS: `${tenant.slug},${otherTenant.slug}`,
        }),
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('/api/tenant dice qué proveedores tiene la marca; fuera de la lista → 404 con código', async () => {
    const on = publicTenantSchema.parse(
      (await http().get('/api/tenant').set('X-Tenant-Slug', tenant.slug).expect(200)).body,
    );
    expect(on.socialLogin).toEqual({ google: true, apple: true });

    const off = publicTenantSchema.parse(
      (await http().get('/api/tenant').set('X-Tenant-Slug', offTenant.slug).expect(200)).body,
    );
    expect(off.socialLogin).toEqual({ google: false, apple: false });

    const response = await social('google', { idToken: googleToken() }, offTenant.slug).expect(404);
    expect(response.body).toMatchObject({ code: 'SOCIAL_LOGIN_UNAVAILABLE' });
  });

  it('Google con email nuevo verificado: crea la cuenta, con bono e identidad; la 2ª vez entra a la misma', async () => {
    const sub = uniqueSub();
    const email = `nueva-${sub.slice(0, 8)}@Example.com`;
    const nonce = 'n'.repeat(24);
    const body = await signIn('google', {
      idToken: googleToken({ sub, email, nonce, aud: GOOGLE_IOS_CLIENT_ID }),
      nonce,
    });
    expect(body.customer).toMatchObject({
      email: email.toLowerCase(),
      firstName: 'Ana',
      lastName: 'Gómez',
      isGuest: false,
    });

    const row = await prisma.customer.findUniqueOrThrow({ where: { id: body.customer.id } });
    expect(row.passwordHash).toBeNull();
    expect(row.emailVerifiedAt).not.toBeNull();
    expect(await bonusPoints(row.id)).toBe(50);
    expect(await prisma.customerIdentity.findMany({ where: { customerId: row.id } })).toEqual([
      expect.objectContaining({
        tenantId: tenant.id,
        provider: 'google',
        subject: sub,
        email: email.toLowerCase(),
      }),
    ]);

    const me = customerSchema.parse(
      (
        await http()
          .get('/api/me')
          .set('X-Tenant-Slug', tenant.slug)
          .set('Authorization', `Bearer ${body.accessToken}`)
          .expect(200)
      ).body,
    );
    expect(me.id).toBe(row.id);

    const again = await signIn('google', { idToken: googleToken({ sub, email }) });
    expect(again.customer.id).toBe(row.id);
    expect(await bonusPoints(row.id)).toBe(50);

    await http()
      .post('/api/auth/refresh')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ refreshToken: again.refreshToken })
      .expect(200);
  });

  it('email verificado de una cuenta con contraseña: se vincula, sin bono extra, y la contraseña sigue', async () => {
    const email = `con-clave-${uniqueSub().slice(0, 8)}@example.com`;
    const registered = await registerCustomer(app, tenant.slug, { email });

    const body = await signIn('google', { idToken: googleToken({ sub: uniqueSub(), email }) });
    expect(body.customer.id).toBe(registered.customer.id);
    expect(await bonusPoints(registered.customer.id)).toBe(50);

    await http()
      .post('/api/auth/login')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ email, password: 'customer-password-123' })
      .expect(200);
  });

  it('sin email verificado no crea ni vincula: 400 con código', async () => {
    const email = `sin-verificar-${uniqueSub().slice(0, 8)}@example.com`;
    const response = await social('google', {
      idToken: googleToken({ sub: uniqueSub(), email, email_verified: false }),
    }).expect(400);
    expect(response.body).toMatchObject({ code: 'SOCIAL_EMAIL_UNVERIFIED' });
    expect(await prisma.customer.count({ where: { tenantId: tenant.id, email } })).toBe(0);

    await social('google', { idToken: googleToken({ sub: uniqueSub(), email: undefined }) }).expect(
      400,
    );
  });

  it('token inválido → 401 SOCIAL_TOKEN_INVALID; cuerpo inválido → 400', async () => {
    const now = Math.floor(Date.now() / 1000);
    const nonce = 'x'.repeat(20);
    const bad = [
      googleToken({ aud: 'app-ajena.apps.googleusercontent.com' }),
      googleToken({ iss: 'https://evil.test' }),
      googleToken({ exp: now - 3600 }),
      signToken(strangerKey, googleClaims()),
      // Token de Apple presentado como de Google: otro JWKS, otro emisor.
      appleToken(),
    ];
    for (const idToken of bad) {
      const response = await social('google', { idToken }).expect(401);
      expect(response.body).toMatchObject({
        code: 'SOCIAL_TOKEN_INVALID',
        message: 'No se pudo verificar la cuenta del proveedor',
      });
    }
    await social('google', { idToken: googleToken({ nonce: 'y'.repeat(20) }), nonce }).expect(401);

    await social('google', {}).expect(400);
    await social('google', { idToken: googleToken(), nonce: 'corto' }).expect(400);
  });

  it('Apple: nombre del cuerpo la 1ª vez y email relay; la 2ª vez solo el sub alcanza', async () => {
    const sub = `001.${uniqueSub()}.01`;
    const email = `${uniqueSub().slice(0, 10)}@privaterelay.appleid.com`;
    const first = await signIn('apple', {
      idToken: appleToken({ sub, email }),
      firstName: ' Leo ',
      lastName: 'Ruiz',
    });
    expect(first.customer).toMatchObject({ email, firstName: 'Leo', lastName: 'Ruiz' });
    expect(await bonusPoints(first.customer.id)).toBe(50);

    const second = await signIn('apple', {
      idToken: appleToken({ sub, email: undefined, email_verified: undefined }),
    });
    expect(second.customer.id).toBe(first.customer.id);
    expect(second.customer.firstName).toBe('Leo');
  });

  it('cuenta solo-social: el login con contraseña da el 401 genérico; borrarla borra la identidad', async () => {
    const sub = uniqueSub();
    const email = `solo-social-${sub.slice(0, 8)}@example.com`;
    const body = await signIn('google', { idToken: googleToken({ sub, email }) });

    const login = await http()
      .post('/api/auth/login')
      .set('X-Tenant-Slug', tenant.slug)
      .send({ email, password: 'cualquier-clave-123' })
      .expect(401);
    expect(login.body.message).toBe('Email o contraseña incorrectos');

    await http()
      .delete('/api/me')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${body.accessToken}`)
      .expect(204);
    expect(await prisma.customerIdentity.count({ where: { subject: sub } })).toBe(0);

    const again = await signIn('google', { idToken: googleToken({ sub, email }) });
    expect(again.customer.id).not.toBe(body.customer.id);
  });

  it('un invitado con el mismo email no se convierte: se crea una cuenta aparte', async () => {
    const email = `invitado-${uniqueSub().slice(0, 8)}@example.com`;
    const guest = customerAuthResponseSchema.parse(
      (
        await http()
          .post('/api/auth/guest')
          .set('X-Tenant-Slug', tenant.slug)
          .send({ firstName: 'Leo', email })
          .expect(201)
      ).body,
    );

    const body = await signIn('google', { idToken: googleToken({ sub: uniqueSub(), email }) });
    expect(body.customer.id).not.toBe(guest.customer.id);
    expect(body.customer.isGuest).toBe(false);
    const guestRow = await prisma.customer.findUniqueOrThrow({ where: { id: guest.customer.id } });
    expect(guestRow.isGuest).toBe(true);
    expect(await prisma.customerIdentity.count({ where: { customerId: guest.customer.id } })).toBe(
      0,
    );
  });

  it('el mismo sub en otra marca es otra cuenta (aislamiento por tenant)', async () => {
    const sub = uniqueSub();
    const email = `dos-marcas-${sub.slice(0, 8)}@example.com`;
    const a = await signIn('google', { idToken: googleToken({ sub, email }) });
    const b = await signIn('google', { idToken: googleToken({ sub, email }) }, otherTenant.slug);
    expect(b.customer.id).not.toBe(a.customer.id);
    const rowB = await prisma.customer.findUniqueOrThrow({ where: { id: b.customer.id } });
    expect(rowB.tenantId).toBe(otherTenant.id);
  });

  it('rate limit por IP → 429', async () => {
    const previous = process.env.AUTH_SOCIAL_RATE_LIMIT_PER_HOUR;
    process.env.AUTH_SOCIAL_RATE_LIMIT_PER_HOUR = '1';
    try {
      // Esta suite ya pasó el tope de 1 en la ventana de la hora.
      await social('apple', { idToken: appleToken() }).expect(429);
    } finally {
      process.env.AUTH_SOCIAL_RATE_LIMIT_PER_HOUR = previous;
    }
  });
});
