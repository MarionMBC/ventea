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
import { SquareApiError } from '@/modules/square/square.client';

import {
  FAKE_LOCATION_ID,
  FakeSquareClient,
  rewardsItem,
  squareSettings,
  type RewardsPrices,
} from './fake-square';
import { createApp, createRawPrisma, loginStaff, seedTenant, type TestTenant } from './helpers';

/**
 * TASK-048/052: con Square conectado, todo el programa de puntos se edita en Square con el ítem de
 * configuración «App Rewards» (precio de cada variación = valor), incluido activarlo: activo ⇔
 * el ítem existe, no está archivado y está en la location. El sync lo lleva al programa de
 * Ventea; el ítem no entra al menú; el panel y el import de menú no tocan nada. Transición: hasta
 * que el sync ve el ítem por primera vez, el programa conserva su configuración (no se apaga).
 */
describe('Puntos configurados en Square (TASK-048/052)', () => {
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
  const addRewardsItem = (prices: RewardsPrices) => {
    const base = square.objects.find(
      (o) => o.type === 'ITEM' && (o as SquareItem).item_data?.categories?.length,
    ) as SquareItem;
    const item = structuredClone(base);
    const config = rewardsItem(prices);
    item.id = 'APP_REWARDS';
    item.item_data!.name = '  app rewards ';
    item.item_data!.image_ids = [];
    item.item_data!.modifier_list_info = [];
    item.item_data!.variations = [
      ...(config.item_data!.variations ?? []),
      variation('V_NOTE', 'Notes', 999),
      variation('V_OPEN', 'Points per purchase', null),
    ] as never;
    square.objects = [...square.objects.filter((o) => o.id !== 'APP_REWARDS'), item];
  };
  const rewardsObject = () => square.objects.find((o) => o.id === 'APP_REWARDS') as SquareItem;

  const ALL = { signup: 7500, perDollar: 250, qr: 3000, pointValue: 5, minRedeem: 2000 };
  const FROM_SQUARE = {
    isEnabled: true,
    signupBonusPoints: 75,
    pointsPerCurrencyUnit: 2.5,
    qrScanPoints: 30,
    redemptionValueCents: 5,
    minPointsToRedeem: 20,
  };
  const PANEL_INPUT = {
    isEnabled: false,
    pointsPerCurrencyUnit: 9,
    redemptionValueCents: 3,
    minPointsToRedeem: 7,
    signupBonusPoints: 1,
    qrScanPoints: 1,
  };
  const PROGRAM_FIELDS = {
    isEnabled: true,
    pointsPerCurrencyUnit: true,
    redemptionValueCents: true,
    minPointsToRedeem: true,
    signupBonusPoints: true,
    qrScanPoints: true,
    configSource: true,
  } as const;
  const programRow = () =>
    prisma.rewardProgram.findUniqueOrThrow({
      where: { tenantId: tenant.id },
      select: PROGRAM_FIELDS,
    });
  const appProgram = async () =>
    publicTenantSchema.parse(
      (await http().get('/api/tenant').set('X-Tenant-Slug', tenant.slug).expect(200)).body,
    ).rewardProgram;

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

  it('ítem nunca visto: el sync no toca el programa y avisa; el panel pide crear el ítem (transición)', async () => {
    const before = await programRow();
    expect(before).toMatchObject({ isEnabled: true, configSource: 'panel' });
    // Antes del primer sync ya es solo lectura: Square está conectado para la marca.
    expect(await overview()).toMatchObject({
      configSource: 'square',
      squareItemName: 'App Rewards',
      squareItemPending: true,
      squareLastSyncAt: null,
    });

    const warn = jest.spyOn(Logger.prototype, 'warn');
    const result = await sync();
    expect(result.rewards).toEqual({ enabled: true, updated: false, pending: true });
    expect(warn).toHaveBeenCalledWith(
      `Puntos de la marca ${tenant.id}: «App Rewards» no existe en Square: el programa conserva su configuración actual`,
    );
    warn.mockRestore();
    expect(await programRow()).toEqual(before);
    expect((await appProgram()).isEnabled).toBe(true);

    const data = await overview();
    expect(data).toMatchObject({ configSource: 'square', squareItemPending: true });
    expect(data.squareLastSyncAt).not.toBeNull();

    // El panel tampoco escribe mientras tanto.
    await as('put', '/api/staff/rewards/program').send(PANEL_INPUT).expect(200);
    expect((await sync()).rewards).toEqual({ enabled: true, updated: false, pending: true });
    expect(await programRow()).toEqual(before);
  });

  it('con «App Rewards» el sync fija las 5 variaciones y activa el programa; el ítem no entra al menú (AC1)', async () => {
    addRewardsItem(ALL);
    const result = await sync();
    expect(result.rewards).toEqual({ enabled: true, updated: true, pending: false });
    expect(result.items.created).toBe(0);
    expect((await menuNames()).some((name) => /app rewards/i.test(name))).toBe(false);

    const data = await overview();
    expect(data).toMatchObject({ configSource: 'square', squareItemPending: false });
    expect(data.program).toEqual(FROM_SQUARE);
    // Lo que lee la app para sumar y canjear (checkout: punto a $0.05, mínimo 20).
    expect(await appProgram()).toMatchObject({
      isEnabled: true,
      signupBonusPoints: 75,
      qrScanPoints: 30,
      redemptionValueCents: 5,
      minPointsToRedeem: 20,
    });
    const qr = (await as('get', '/api/staff/rewards/qr').expect(200)).body as RewardQr;
    expect(qr).toMatchObject({ enabled: true, points: 30 });

    // Segunda corrida sin cambios en Square: no escribe.
    const again = await sync();
    expect(again.rewards).toEqual({ enabled: true, updated: false, pending: false });
    expect(again.changes).toBe(0);
  });

  it('si Square falla al listar el catálogo (5xx o red), el programa y sus valores quedan intactos', async () => {
    const before = await programRow();
    const once = jest
      .spyOn(square, 'listCatalog')
      .mockRejectedValueOnce(new SquareApiError(503, [{ code: 'SERVICE_UNAVAILABLE' }]));
    await as('post', '/api/staff/square/sync').expect(502);
    once.mockRestore();
    square.failing.add('listCatalog');
    await as('post', '/api/staff/square/sync').expect(502);
    square.failing.delete('listCatalog');
    expect(await programRow()).toEqual(before);
    expect((await overview()).program).toEqual(FROM_SQUARE);
  });

  it('desde el panel no cambia nada, ni el interruptor (AC3)', async () => {
    const saved = (await as('put', '/api/staff/rewards/program').send(PANEL_INPUT).expect(200))
      .body as StaffRewards;
    expect(saved.program).toEqual(FROM_SQUARE);
    expect(saved.configSource).toBe('square');
    const row = await prisma.rewardProgram.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(row).toMatchObject(FROM_SQUARE);
  });

  it('el import de menú no pisa ningún campo (AC4)', async () => {
    const result = await importMenu(
      prisma,
      tenant.slug,
      {
        rewardProgram: PANEL_INPUT,
        categories: [{ name: 'Wings', items: [{ name: 'Wing', basePriceCents: 100 }] }],
      },
      { squareConnected: true },
    );
    expect(result).toMatchObject({ rewardProgramUpdated: false, rewardProgramSkipped: true });
    expect((await overview()).program).toEqual(FROM_SQUARE);
  });

  it('«Point value» fuera de tope se ignora con aviso en el log y conserva el valor', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    addRewardsItem({ ...ALL, pointValue: 500 });
    expect((await sync()).rewards).toEqual({ enabled: true, updated: false, pending: false });
    expect((await overview()).program.redemptionValueCents).toBe(5);
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/variación de «App Rewards» para redemptionValueCents ignorada/),
    );
    warn.mockRestore();
  });

  it('sin «Point value» ni «Min redeem»: conservan su valor; con precio $0 el dueño los pone en 0', async () => {
    const { pointValue: _pointValue, minRedeem: _minRedeem, ...rest } = ALL;
    addRewardsItem(rest);
    expect((await sync()).rewards).toEqual({ enabled: true, updated: false, pending: false });
    expect((await overview()).program).toEqual(FROM_SQUARE);

    addRewardsItem({ ...ALL, pointValue: 0, minRedeem: 0 });
    expect((await sync()).rewards).toEqual({ enabled: true, updated: true, pending: false });
    expect((await overview()).program).toEqual({
      ...FROM_SQUARE,
      redemptionValueCents: 0,
      minPointsToRedeem: 0,
    });
    expect(await appProgram()).toMatchObject({ isEnabled: true, redemptionValueCents: 0 });
    addRewardsItem(ALL);
    await sync();
    expect((await overview()).program).toEqual(FROM_SQUARE);
  });

  it('ítem creado solo con QR scan conserva puntos por $1, bono, valor del punto y mínimo', async () => {
    square.objects = square.objects.filter((o) => o.id !== 'APP_REWARDS');
    await prisma.rewardProgram.update({
      where: { tenantId: tenant.id },
      data: { ...PANEL_INPUT, isEnabled: true, configSource: 'panel' },
    });
    addRewardsItem({ qr: 3000 });
    expect((await sync()).rewards).toEqual({ enabled: true, updated: true, pending: false });
    expect(await programRow()).toEqual({
      ...PANEL_INPUT,
      isEnabled: true,
      qrScanPoints: 30,
      configSource: 'square',
    });
    addRewardsItem(ALL);
    await sync();
    expect((await overview()).program).toEqual(FROM_SQUARE);
  });

  it('con el QR en 0 en Square, la pantalla del QR apunta al ítem de Square', async () => {
    addRewardsItem({ ...ALL, qr: 0 });
    await sync();
    const qr = (await as('get', '/api/staff/rewards/qr').expect(200)).body as RewardQr;
    expect(qr).toEqual({ enabled: false, squareItemName: 'App Rewards' });
  });

  it('un cambio de precio en Square llega en el próximo sync y queda en el log (antes→después)', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    addRewardsItem({ ...ALL, qr: 4000 });
    expect((await sync()).rewards).toEqual({ enabled: true, updated: true, pending: false });
    expect((await overview()).program.qrScanPoints).toBe(40);
    expect(log).toHaveBeenCalledWith(
      `Puntos de la marca ${tenant.id} cambiados desde Square: qrScanPoints 0→40`,
    );
    log.mockRestore();
  });

  it('un ítem que no está en la location configurada apaga el programa (AC2)', async () => {
    const item = rewardsObject();
    item.present_at_all_locations = false;
    item.present_at_location_ids = ['OTRA_LOCATION'];
    expect((await sync()).rewards).toEqual({ enabled: false, updated: true, pending: false });
    item.present_at_all_locations = true;
    item.present_at_location_ids = [];
    expect((await sync()).rewards).toEqual({ enabled: true, updated: true, pending: false });
  });

  it('archivado o borrado: programa apagado, sigue mandando Square (AC2)', async () => {
    rewardsObject().item_data!.is_archived = true;
    expect((await sync()).rewards).toEqual({ enabled: false, updated: true, pending: false });
    expect((await overview()).program.isEnabled).toBe(false);

    square.objects = square.objects.filter((o) => o.id !== 'APP_REWARDS');
    expect((await sync()).rewards).toEqual({ enabled: false, updated: false, pending: false });
    const data = await overview();
    expect(data.configSource).toBe('square');
    expect(data.program).toMatchObject({ isEnabled: false, qrScanPoints: 40 });
    const saved = (
      await as('put', '/api/staff/rewards/program')
        .send({ ...PANEL_INPUT, isEnabled: true })
        .expect(200)
    ).body as StaffRewards;
    expect(saved.program.isEnabled).toBe(false);
  });

  it('sin Square conectado para la marca, el import de menú manda y deja el origen en panel', async () => {
    const result = await importMenu(
      prisma,
      tenant.slug,
      {
        rewardProgram: PANEL_INPUT,
        categories: [{ name: 'Wings', items: [{ name: 'Wing', basePriceCents: 100 }] }],
      },
      { squareConnected: false },
    );
    expect(result).toMatchObject({ rewardProgramUpdated: true, rewardProgramSkipped: false });
    expect(await programRow()).toEqual({ ...PANEL_INPUT, configSource: 'panel' });
  });
});
