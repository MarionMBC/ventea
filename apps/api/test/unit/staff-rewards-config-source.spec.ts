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

function build(squareEnabled: boolean, stored: 'panel' | 'square') {
  const updateMany = jest.fn<() => Promise<unknown>>().mockResolvedValue({ count: 1 });
  const rewardProgram = {
    findFirst: jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ...PROGRAM, configSource: stored }),
    upsert: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
    updateMany,
  };
  const prisma = {
    tenant: {
      findUnique: jest.fn<() => Promise<unknown>>().mockResolvedValue({ currency: 'USD' }),
    },
    rewardProgram,
    rewardCatalogItem: { findMany: jest.fn<() => Promise<unknown>>().mockResolvedValue([]) },
    $transaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb({ rewardProgram })),
  };
  const square = { enabled: squareEnabled, rewardsItemName: 'App Rewards' } as SquareSettings;
  const service = new StaffRewardsService(prisma as never, {} as never, square);
  return { service, updateMany };
}

const INPUT = {
  isEnabled: true,
  pointsPerCurrencyUnit: 2,
  redemptionValueCents: 5,
  minPointsToRedeem: 10,
  signupBonusPoints: 3,
  qrScanPoints: 4,
};

describe('origen de la configuración de puntos (TASK-048, review ronda 2)', () => {
  it('guardado «square» con Square apagado: el panel manda y el PUT guarda', async () => {
    const { service, updateMany } = build(false, 'square');
    expect((await service.overview('t1')).configSource).toBe('panel');
    await service.updateProgram('t1', INPUT);
    expect(updateMany).toHaveBeenCalledWith({
      where: { tenantId: 't1' },
      data: { signupBonusPoints: 3, pointsPerCurrencyUnit: 2, qrScanPoints: 4 },
    });
  });

  it('con Square habilitado y «square» guardado: solo lectura, el PUT no pisa a Square', async () => {
    const { service, updateMany } = build(true, 'square');
    expect((await service.overview('t1')).configSource).toBe('square');
    await service.updateProgram('t1', INPUT);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't1', configSource: 'panel' } }),
    );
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
