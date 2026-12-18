import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type {
  PublicTenant,
  RewardBalance,
  RewardCustomerDetail,
  RewardLedgerEntry,
  RewardQr,
  RewardQrClaimResult,
  StaffRewards,
} from '@ventea/shared';
import request from 'supertest';

import { qrSigningKey, qrWindow, signQrToken } from '@/modules/rewards/rewards-qr';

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

describe('QR de puntos del mostrador (TASK-048)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let other: TestTenant;
  let owner: string;
  let cashier: string;
  let otherOwner: string;

  const http = (method: 'get' | 'post' | 'put', url: string, token: string, slug: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('X-Tenant-Slug', slug)
      .set('Authorization', `Bearer ${token}`);

  const PROGRAM = {
    isEnabled: true,
    pointsPerCurrencyUnit: 1,
    redemptionValueCents: 10,
    minPointsToRedeem: 5,
    signupBonusPoints: 50,
  };

  const setProgram = async (body: object, token = owner, slug = tenant.slug) =>
    (await http('put', '/api/staff/rewards/program', token, slug).send(body).expect(200))
      .body as StaffRewards;

  const currentQr = async (token = cashier, slug = tenant.slug) =>
    (await http('get', '/api/staff/rewards/qr', token, slug).expect(200)).body as RewardQr;

  const tokenOf = (qr: RewardQr): string => {
    if (!qr.enabled) throw new Error('QR apagado');
    return qr.token;
  };

  const claim = (customerToken: string, token: string, slug = tenant.slug) =>
    http('post', '/api/rewards/qr/claim', customerToken, slug).send({ token });

  const balanceOf = async (customerToken: string) =>
    (
      (await http('get', '/api/rewards/balance', customerToken, tenant.slug).expect(200))
        .body as RewardBalance
    ).balance;

  beforeAll(async () => {
    app = await createApp();
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'rewards-qr');
    other = await seedTenant(prisma, 'rewards-qr-other');
    owner = (await loginStaff(app, tenant)).accessToken;
    cashier = await loginStaffAs(app, tenant, await createStaffMember(prisma, tenant, 'staff'));
    otherOwner = (await loginStaff(app, other)).accessToken;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('sin puntos por QR configurados el QR está apagado y el reclamo responde QR_DISABLED', async () => {
    expect(await currentQr()).toEqual({ enabled: false });
    const ana = await registerCustomer(app, tenant.slug);
    const key = qrSigningKey(process.env.JWT_SECRET!);
    const valid = signQrToken(key, tenant.id, qrWindow(new Date()));
    const response = await claim(ana.accessToken, valid).expect(409);
    expect(response.body).toMatchObject({ code: 'QR_DISABLED' });
  });

  it('el dueño fija los puntos por QR; un PUT sin el campo los conserva; la app los ve', async () => {
    const saved = await setProgram({ ...PROGRAM, qrScanPoints: 40 });
    expect(saved.program.qrScanPoints).toBe(40);

    // Panel anterior (sin qrScanPoints): no lo pisa.
    const kept = await setProgram({ ...PROGRAM, signupBonusPoints: 60 });
    expect(kept.program).toMatchObject({ signupBonusPoints: 60, qrScanPoints: 40 });

    const publicTenant = (
      await request(app.getHttpServer())
        .get('/api/tenant')
        .set('X-Tenant-Slug', tenant.slug)
        .expect(200)
    ).body as PublicTenant;
    expect(publicTenant.rewardProgram.qrScanPoints).toBe(40);

    await http('put', '/api/staff/rewards/program', owner, tenant.slug)
      .send({ ...PROGRAM, qrScanPoints: -1 })
      .expect(400);
    await http('put', '/api/staff/rewards/program', cashier, tenant.slug)
      .send({ ...PROGRAM, qrScanPoints: 999 })
      .expect(403);
  });

  it('cualquier staff ve el QR vigente; el cliente no', async () => {
    const qr = await currentQr();
    expect(qr).toMatchObject({ enabled: true, points: 40, windowSeconds: 60 });
    if (!qr.enabled) return;
    expect(qr.token).toMatch(/^VQ1\.\d+\.[\w-]+$/);
    expect(new Date(qr.expiresAt).getTime()).toBeGreaterThan(Date.now() - 1000);

    const ana = await registerCustomer(app, tenant.slug);
    await http('get', '/api/staff/rewards/qr', ana.accessToken, tenant.slug).expect(401);
    await request(app.getHttpServer())
      .get('/api/staff/rewards/qr')
      .set('X-Tenant-Slug', tenant.slug)
      .expect(401);
  });

  it('el cliente escanea y suma los puntos una vez por día', async () => {
    const ana = await registerCustomer(app, tenant.slug);
    const before = await balanceOf(ana.accessToken);

    const first = (await claim(ana.accessToken, tokenOf(await currentQr())).expect(200))
      .body as RewardQrClaimResult;
    expect(first).toEqual({ points: 40, balance: before + 40 });

    const again = await claim(ana.accessToken, tokenOf(await currentQr())).expect(409);
    expect(again.body).toMatchObject({ code: 'QR_ALREADY_CLAIMED_TODAY' });
    expect(await balanceOf(ana.accessToken)).toBe(before + 40);

    const ledger = (await http('get', '/api/rewards/ledger', ana.accessToken, tenant.slug))
      .body as RewardLedgerEntry[];
    expect(ledger.filter((entry) => entry.reason === 'qr_scan')).toEqual([
      expect.objectContaining({ points: 40, orderId: null }),
    ]);

    // El historial del cliente en el panel muestra el motivo nuevo.
    const detail = await http(
      'get',
      `/api/staff/rewards/customers/${ana.customer.id}`,
      owner,
      tenant.slug,
    ).expect(200);
    expect((detail.body as RewardCustomerDetail).entries[0]?.reason).toBe('qr_scan');
  });

  it('escaneos simultáneos del mismo cliente acreditan una sola vez', async () => {
    const luis = await registerCustomer(app, tenant.slug);
    const token = tokenOf(await currentQr());
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => claim(luis.accessToken, token)),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    for (const response of responses.filter((r) => r.status === 409)) {
      expect(response.body).toMatchObject({ code: 'QR_ALREADY_CLAIMED_TODAY' });
    }
    expect(
      await prisma.rewardLedgerEntry.count({
        where: { customerId: luis.customer.id, reason: 'qr_scan' },
      }),
    ).toBe(1);
    expect(await prisma.rewardQrClaim.count({ where: { customerId: luis.customer.id } })).toBe(1);
  });

  it('QR viejo, de otra marca o basura no da puntos', async () => {
    const eva = await registerCustomer(app, tenant.slug);
    const key = qrSigningKey(process.env.JWT_SECRET!);
    const old = signQrToken(key, tenant.id, qrWindow(new Date()) - 3);
    expect((await claim(eva.accessToken, old).expect(400)).body).toMatchObject({
      code: 'QR_EXPIRED',
    });

    await setProgram({ ...PROGRAM, qrScanPoints: 15 }, otherOwner, other.slug);
    const otherToken = tokenOf(await currentQr(otherOwner, other.slug));
    expect((await claim(eva.accessToken, otherToken).expect(400)).body).toMatchObject({
      code: 'QR_INVALID',
    });
    expect((await claim(eva.accessToken, 'https://example.com').expect(400)).body).toMatchObject({
      code: 'QR_INVALID',
    });

    await http('post', '/api/rewards/qr/claim', eva.accessToken, tenant.slug).send({}).expect(400);
    await http('post', '/api/rewards/qr/claim', eva.accessToken, tenant.slug)
      .send({ token: 'x', points: 1000 })
      .expect(400);
    await http('post', '/api/rewards/qr/claim', eva.accessToken, tenant.slug)
      .send({ token: 'x'.repeat(513) })
      .expect(400);
    // Staff no reclama puntos.
    await claim(cashier, tokenOf(await currentQr())).expect(401);

    expect(await balanceOf(eva.accessToken)).toBe(60);
  });

  it('con el programa apagado el QR se apaga y no acredita', async () => {
    const token = tokenOf(await currentQr());
    await setProgram({ ...PROGRAM, isEnabled: false, qrScanPoints: 40 });
    expect(await currentQr()).toEqual({ enabled: false });
    const leo = await registerCustomer(app, tenant.slug);
    expect((await claim(leo.accessToken, token).expect(409)).body).toMatchObject({
      code: 'QR_DISABLED',
    });
    await setProgram({ ...PROGRAM, qrScanPoints: 40 });
  });

  it('tope de intentos por cliente y minuto (429)', async () => {
    const max = await registerCustomer(app, tenant.slug);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await claim(max.accessToken, 'basura').expect(400);
    }
    const blocked = await claim(max.accessToken, tokenOf(await currentQr())).expect(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(await balanceOf(max.accessToken)).toBe(50);
  });
});
