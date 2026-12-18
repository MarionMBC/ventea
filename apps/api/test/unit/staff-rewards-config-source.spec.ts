import { jest } from '@jest/globals';

import { menuFileSchema } from '@/modules/catalog/menu-import';
import { StaffRewardsService } from '@/modules/rewards/staff-rewards.service';
import type { SquareSettings } from '@/modules/square/square.settings';

const PROGRAM = {
  isEnabled: true,
  pointsPerCurrencyUnit: 1,
  redemptionValueCents: 5,
  minPointsToRedeem: 10,
  signupBonusPoints: 0,
  qrScanPoints: 0,
};

function build(squareSlug: string | null, stored: 'panel' | 'square') {
  const upsert = jest.fn<() => Promise<unknown>>().mockResolvedValue({});
  const rewardProgram = {
    findFirst: jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ...PROGRAM, configSource: stored }),
    upsert,
  };
  const prisma = {
    tenant: {
      findUnique: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ currency: 'USD', slug: 'carolina' }),
    },
    rewardProgram,
    rewardCatalogItem: { findMany: jest.fn<() => Promise<unknown>>().mockResolvedValue([]) },
  };
  const square = {
    enabled: squareSlug !== null,
    rewardsItemName: 'App Rewards',
    enabledFor: (slug: string) => squareSlug !== null && slug === squareSlug,
  } as SquareSettings;
  const service = new StaffRewardsService(prisma as never, {} as never, square);
  return { service, upsert };
}

const INPUT = {
  isEnabled: true,
  pointsPerCurrencyUnit: 2,
  redemptionValueCents: 5,
  minPointsToRedeem: 10,
  signupBonusPoints: 3,
  qrScanPoints: 4,
};

describe('origen de la configuración de puntos (TASK-048/052)', () => {
  it('con Square conectado para la marca: solo lectura y el PUT no escribe nada', async () => {
    const { service, upsert } = build('carolina', 'panel');
    expect(await service.overview('t1')).toMatchObject({
      configSource: 'square',
      squareItemName: 'App Rewards',
    });
    const after = await service.updateProgram('t1', INPUT);
    expect(upsert).not.toHaveBeenCalled();
    expect(after.program).toEqual(PROGRAM);
  });

  it('guardado «square» con Square apagado: el panel manda, guarda todo y vuelve a «panel»', async () => {
    const { service, upsert } = build(null, 'square');
    expect(await service.overview('t1')).toMatchObject({
      configSource: 'panel',
      squareItemName: null,
    });
    await service.updateProgram('t1', INPUT);
    expect(upsert).toHaveBeenCalledWith({
      where: { tenantId: 't1' },
      create: { tenantId: 't1', ...INPUT, configSource: 'panel' },
      update: { ...INPUT, configSource: 'panel' },
    });
  });

  it('Square conectado para otra marca: esta marca se edita en el panel', async () => {
    const { service, upsert } = build('otra-marca', 'panel');
    expect((await service.overview('t1')).configSource).toBe('panel');
    await service.updateProgram('t1', INPUT);
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe('archivo de menú: tope de puntos del QR', () => {
  const file = (qrScanPoints: number) => ({
    rewardProgram: {
      isEnabled: true,
      pointsPerCurrencyUnit: 1,
      redemptionValueCents: 5,
      minPointsToRedeem: 10,
      signupBonusPoints: 0,
      qrScanPoints,
    },
    categories: [{ name: 'Café', items: [] }],
  });

  it('acepta el tope y rechaza un valor mayor', () => {
    expect(menuFileSchema.safeParse(file(1_000_000)).success).toBe(true);
    expect(menuFileSchema.safeParse(file(1_000_001)).success).toBe(false);
  });
});
