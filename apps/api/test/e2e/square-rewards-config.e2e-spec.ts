import { jest } from '@jest/globals';
import { Logger, type INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import {
  publicMenuSchema,
  publicTenantSchema,
  type RewardQr,
  type StaffRewards,
} from '@ventea/shared';
import request from 'supertest';

import { importMenu } from '@/modules/catalog/menu-import';
import type { SquareItem } from '@/modules/square/square-catalog';
import type { SquareSyncResult } from '@/modules/square/square-sync.service';

import { FAKE_LOCATION_ID, FakeSquareClient, squareSettings } from './fake-square';
import { createApp, createRawPrisma, loginStaff, seedTenant, type TestTenant } from './helpers';

/**
 * TASK-048: los puntos de la app se editan en Square con el ítem de configuración «App Rewards»
 * (precio de cada variación = puntos). El sync los lleva al programa de Ventea; el ítem no entra
 * al menú; el panel los muestra en solo lectura.
 */
describe('Puntos configurados en Square (TASK-048)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let square: FakeSquareClient;
  let owner: string;

  const http = () => request(app.getHttpServer());
  const as = (method: 'get' | 'post' | 'put', url: string) =>
    http()[method](url).set('X-Tenant-Slug', tenant.slug).set('Authorization', `Bearer ${owner}`);

  const sync = async () =>
    (await as('post', '/api/staff/square/sync').expect(200)).body as SquareSyncResult;
  const overview = async () =>
    (await as('get', '/api/staff/rewards').expect(200)).body as StaffRewards;
  const menuNames = async () =>
    publicMenuSchema
      .parse((await http().get('/api/menu').set('X-Tenant-Slug', tenant.slug).expect(200)).body)
      .categories.flatMap((category) => category.items.map((item) => item.name));

  const variation = (id: string, name: string, cents: number | null) => ({
    type: 'ITEM_VARIATION',
    id,
    present_at_all_locations: true,
    item_variation_data: {
      name,
      ...(cents === null
        ? { pricing_type: 'VARIABLE_PRICING' }
        : { pricing_type: 'FIXED_PRICING', price_money: { amount: cents, currency: 'USD' } }),
    },
  });

  /** «App Rewards» clonado de un ítem del menú: aunque esté en una categoría del menú, no entra. */
  const addRewardsItem = (prices: { signup: number; perDollar: number; qr: number }) => {
    const base = square.objects.find(
      (o) => o.type === 'ITEM' && (o as SquareItem).item_data?.categories?.length,
    ) as SquareItem;
    const item = structuredClone(base);
    item.id = 'APP_REWARDS';
    item.item_data!.name = '  app rewards ';
    item.item_data!.image_ids = [];
    item.item_data!.modifier_list_info = [];
    item.item_data!.variations = [
      variation('V_SIGNUP', 'Sign up', prices.signup),
      variation('V_DOLLAR', 'Per $1', prices.perDollar),
      variation('V_QR', 'QR scan', prices.qr),
      variation('V_NOTE', 'Notes', 999),
      variation('V_OPEN', 'Points per purchase', null),
    ] as never;
    square.objects = [...square.objects.filter((o) => o.id !== 'APP_REWARDS'), item];
  };

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'square-rewards');
    await prisma.tenant.update({ where: { id: tenant.id }, data: { currency: 'USD' } });
    square = new FakeSquareClient();
    app = await createApp({
      square: {
        client: square,
        settings: squareSettings({
          SQUARE_ACCESS_TOKEN: 'test-token',
          SQUARE_LOCATION_ID: FAKE_LOCATION_ID,
          SQUARE_TENANT_SLUG: tenant.slug,
          SQUARE_SYNC_INTERVAL_MIN: '0',
        }),
      },
    });
    owner = (await loginStaff(app, tenant)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('sin el ítem: los puntos se editan en el panel, que sabe cómo pasarlos a Square', async () => {
    const result = await sync();
    expect(result.rewards).toEqual({ source: 'panel', updated: false });
    expect(await overview()).toMatchObject({
      configSource: 'panel',
      squareItemName: 'App Rewards',
    });
  });

  it('con «App Rewards» el sync fija registro, puntos por $1 y QR; el ítem no entra al menú', async () => {
    addRewardsItem({ signup: 7500, perDollar: 250, qr: 3000 });
    const result = await sync();
    expect(result.rewards).toEqual({ source: 'square', updated: true });
    expect(result.items.created).toBe(0);
    expect(await menuNames()).not.toContain('  app rewards ');
    expect((await menuNames()).some((name) => /app rewards/i.test(name))).toBe(false);

    const data = await overview();
    expect(data.configSource).toBe('square');
    expect(data.program).toMatchObject({
      signupBonusPoints: 75,
      pointsPerCurrencyUnit: 2.5,
      qrScanPoints: 30,
    });
    const tenantBody = publicTenantSchema.parse(
      (await http().get('/api/tenant').set('X-Tenant-Slug', tenant.slug).expect(200)).body,
    );
    expect(tenantBody.rewardProgram).toMatchObject({ signupBonusPoints: 75, qrScanPoints: 30 });
    const qr = (await as('get', '/api/staff/rewards/qr').expect(200)).body as RewardQr;
    expect(qr).toMatchObject({ enabled: true, points: 30 });

    // Segunda corrida sin cambios en Square: no escribe.
    const again = await sync();
    expect(again.rewards).toEqual({ source: 'square', updated: false });
    expect(again.changes).toBe(0);
  });

  it('desde el panel solo cambia lo que no manda Square', async () => {
    const saved = (
      await as('put', '/api/staff/rewards/program')
        .send({
          isEnabled: true,
          pointsPerCurrencyUnit: 9,
          redemptionValueCents: 3,
          minPointsToRedeem: 7,
          signupBonusPoints: 1,
          qrScanPoints: 1,
        })
        .expect(200)
    ).body as StaffRewards;
    expect(saved.program).toMatchObject({
      pointsPerCurrencyUnit: 2.5,
      signupBonusPoints: 75,
      qrScanPoints: 30,
      redemptionValueCents: 3,
      minPointsToRedeem: 7,
    });
  });

  it('el import de menú no pisa lo que manda Square', async () => {
    await importMenu(prisma, tenant.slug, {
      rewardProgram: {
        isEnabled: true,
        pointsPerCurrencyUnit: 7,
        redemptionValueCents: 4,
        minPointsToRedeem: 8,
        signupBonusPoints: 2,
        qrScanPoints: 2,
      },
      categories: [{ name: 'Wings', items: [{ name: 'Wing', basePriceCents: 100 }] }],
    });
    expect((await overview()).program).toMatchObject({
      pointsPerCurrencyUnit: 2.5,
      signupBonusPoints: 75,
      qrScanPoints: 30,
      redemptionValueCents: 4,
      minPointsToRedeem: 8,
    });
  });

  it('con el QR en 0 en Square, la pantalla del QR apunta al ítem de Square', async () => {
    addRewardsItem({ signup: 7500, perDollar: 250, qr: 0 });
    await sync();
    const qr = (await as('get', '/api/staff/rewards/qr').expect(200)).body as RewardQr;
    expect(qr).toEqual({ enabled: false, squareItemName: 'App Rewards' });
  });

  it('un cambio de precio en Square llega en el próximo sync y queda en el log (antes→después)', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    addRewardsItem({ signup: 7500, perDollar: 250, qr: 4000 });
    expect((await sync()).rewards).toEqual({ source: 'square', updated: true });
    expect((await overview()).program.qrScanPoints).toBe(40);
    expect(log).toHaveBeenCalledWith(
      `Puntos de la marca ${tenant.id} cambiados desde Square: qrScanPoints 0→40`,
    );
    log.mockRestore();
  });

  it('un ítem que no está en la location configurada no cuenta', async () => {
    const item = square.objects.find((o) => o.id === 'APP_REWARDS') as SquareItem;
    item.present_at_all_locations = false;
    item.present_at_location_ids = ['OTRA_LOCATION'];
    expect((await sync()).rewards).toEqual({ source: 'panel', updated: true });
    item.present_at_all_locations = true;
    item.present_at_location_ids = [];
    expect((await sync()).rewards).toEqual({ source: 'square', updated: true });
  });

  it('sin el ítem vuelve a mandar el panel, con los últimos valores', async () => {
    square.objects = square.objects.filter((o) => o.id !== 'APP_REWARDS');
    expect((await sync()).rewards).toEqual({ source: 'panel', updated: true });
    const data = await overview();
    expect(data.configSource).toBe('panel');
    expect(data.program.qrScanPoints).toBe(40);

    const saved = (
      await as('put', '/api/staff/rewards/program')
        .send({
          isEnabled: true,
          pointsPerCurrencyUnit: 1,
          redemptionValueCents: 3,
          minPointsToRedeem: 7,
          signupBonusPoints: 10,
          qrScanPoints: 5,
        })
        .expect(200)
    ).body as StaffRewards;
    expect(saved.program).toMatchObject({ signupBonusPoints: 10, qrScanPoints: 5 });
  });
});
