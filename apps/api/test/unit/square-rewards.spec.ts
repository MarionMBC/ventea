import { jest } from '@jest/globals';
import { REWARDS_MAX_POINTS } from '@ventea/shared';

import type { CatalogObject } from '@/modules/square/square-catalog';
import {
  applyRewardsConfig,
  isRewardsItem,
  readRewardsConfig,
  rewardsField,
} from '@/modules/square/square-rewards';

const LOC = 'L_MAIN';

const variation = (name: string, cents?: number, extra: Record<string, unknown> = {}) => ({
  type: 'ITEM_VARIATION',
  id: `V_${name}`,
  item_variation_data: {
    name,
    pricing_type: cents === undefined ? 'VARIABLE_PRICING' : 'FIXED_PRICING',
    ...(cents === undefined ? {} : { price_money: { amount: cents, currency: 'USD' } }),
  },
  ...extra,
});

const item = (name: string, variations: unknown[], extra: Record<string, unknown> = {}) =>
  ({
    type: 'ITEM',
    id: `I_${name}`,
    item_data: { name, variations, ...extra },
  }) as unknown as CatalogObject;

describe('ítem de configuración de puntos en Square (TASK-048)', () => {
  it('reconoce el ítem por nombre sin mayúsculas, acentos ni espacios extra', () => {
    expect(isRewardsItem(item('  APP   rewards ', []), 'App Rewards')).toBe(true);
    expect(isRewardsItem(item('Puntos Ápp', []), 'puntos app')).toBe(true);
    expect(isRewardsItem(item('App Rewards Combo', []), 'App Rewards')).toBe(false);
    expect(isRewardsItem({ ...item('App Rewards', []), is_deleted: true }, 'App Rewards')).toBe(
      false,
    );
    expect(isRewardsItem(item('App Rewards', []), '')).toBe(false);
  });

  it('cada variación dice qué parámetro es, en inglés o español', () => {
    expect(rewardsField('Sign up')).toBe('signupBonusPoints');
    expect(rewardsField('Signup bonus')).toBe('signupBonusPoints');
    expect(rewardsField('Registro')).toBe('signupBonusPoints');
    expect(rewardsField('Per $1')).toBe('pointsPerCurrencyUnit');
    expect(rewardsField('Por dólar gastado')).toBe('pointsPerCurrencyUnit');
    expect(rewardsField('Points per purchase')).toBe('pointsPerCurrencyUnit');
    expect(rewardsField('QR scan')).toBe('qrScanPoints');
    expect(rewardsField('Escaneo QR')).toBe('qrScanPoints');
    expect(rewardsField('Point value')).toBe('redemptionValueCents');
    expect(rewardsField('Valor del punto')).toBe('redemptionValueCents');
    expect(rewardsField('Min redeem')).toBe('minPointsToRedeem');
    expect(rewardsField('Mínimo para canjear')).toBe('minPointsToRedeem');
    expect(rewardsField('Regular')).toBeNull();
    expect(rewardsField(undefined)).toBeNull();
  });

  it('precio = puntos: enteros para registro y QR, hasta 2 decimales por $1', () => {
    const config = readRewardsConfig(
      [
        item('Wings', [variation('Sign up', 100)]),
        item('App Rewards', [
          variation('Sign up', 5050),
          variation('Per $1', 150),
          variation('QR scan', 2500),
          variation('Large', 999),
        ]),
      ],
      'App Rewards',
      LOC,
    );
    expect(config).toEqual({
      itemId: 'I_App Rewards',
      signupBonusPoints: 50,
      pointsPerCurrencyUnit: 1.5,
      qrScanPoints: 25,
    });
  });

  it('variación de precio variable o negativa queda en `ignored`; borrada = ausente; la primera gana', () => {
    const config = readRewardsConfig(
      [
        item('App Rewards', [
          variation('Sign up'),
          variation('Per $1', -100),
          variation('QR scan', 1000, { is_deleted: true }),
          variation('QR', 2000),
          variation('QR again', 9000),
        ]),
      ],
      'App Rewards',
      LOC,
    );
    expect(config).toEqual({
      itemId: 'I_App Rewards',
      qrScanPoints: 20,
      ignored: {
        signupBonusPoints: 'sin precio fijo válido',
        pointsPerCurrencyUnit: 'sin precio fijo válido',
      },
    });
  });

  it('una variación inválida y después una válida del mismo parámetro: vale la válida (TASK-052)', () => {
    const config = readRewardsConfig(
      [item('App Rewards', [variation('Sign up'), variation('Registro', 1000)])],
      'App Rewards',
      LOC,
    );
    expect(config).toEqual({ itemId: 'I_App Rewards', signupBonusPoints: 10 });
  });

  it('«Point value» = centavos de 1 punto y «Min redeem» = puntos (TASK-052)', () => {
    const config = readRewardsConfig(
      [item('App Rewards', [variation('Point value', 5), variation('Min redeem', 12_550)])],
      'App Rewards',
      LOC,
    );
    expect(config).toEqual({
      itemId: 'I_App Rewards',
      redemptionValueCents: 5,
      minPointsToRedeem: 125,
    });
    expect(
      readRewardsConfig([item('App Rewards', [variation('Point value', 0)])], 'App Rewards', LOC)
        ?.redemptionValueCents,
    ).toBe(0);
  });

  it('topes de «Point value» ($1) y «Min redeem»: fuera de rango se ignora (TASK-052)', () => {
    const ok = readRewardsConfig(
      [
        item('App Rewards', [
          variation('Point value', 100),
          variation('Min redeem', REWARDS_MAX_POINTS * 100),
        ]),
      ],
      'App Rewards',
      LOC,
    );
    expect(ok).toEqual({
      itemId: 'I_App Rewards',
      redemptionValueCents: 100,
      minPointsToRedeem: REWARDS_MAX_POINTS,
    });
    const over = readRewardsConfig(
      [
        item('App Rewards', [
          variation('Point value', 101),
          variation('Min redeem', (REWARDS_MAX_POINTS + 1) * 100),
        ]),
      ],
      'App Rewards',
      LOC,
    );
    expect(over?.redemptionValueCents).toBeUndefined();
    expect(over?.minPointsToRedeem).toBeUndefined();
    expect(Object.keys(over?.ignored ?? {}).sort()).toEqual([
      'minPointsToRedeem',
      'redemptionValueCents',
    ]);
  });

  it('topes: 1000 puntos por $1', () => {
    const config = readRewardsConfig(
      [item('App Rewards', [variation('Per $1', 500_000)])],
      'App Rewards',
      LOC,
    );
    expect(config?.pointsPerCurrencyUnit).toBe(1000);
  });

  it('sin ítem o archivado → null (programa apagado)', () => {
    expect(readRewardsConfig([item('Wings', [])], 'App Rewards', LOC)).toBeNull();
    expect(
      readRewardsConfig(
        [item('App Rewards', [variation('QR', 100)], { is_archived: true })],
        'App Rewards',
        LOC,
      ),
    ).toBeNull();
  });

  it('topes: 1.000.000 puntos por QR; el registro sigue con el tope del panel', () => {
    const config = readRewardsConfig(
      [item('App Rewards', [variation('QR scan', 500_000_000), variation('Sign up', 500_000_000)])],
      'App Rewards',
      LOC,
    );
    expect(config?.qrScanPoints).toBe(1_000_000);
    expect(config?.signupBonusPoints).toBe(5_000_000);
  });

  it('elige el ítem no archivado y presente en la location configurada', () => {
    const archived = {
      ...item('App Rewards', [variation('QR', 100)], { is_archived: true }),
      id: 'I_archived',
    };
    const elsewhere = {
      ...item('App Rewards', [variation('QR', 200)]),
      id: 'I_elsewhere',
      present_at_all_locations: false,
      present_at_location_ids: ['OTHER'],
    };
    const absent = {
      ...item('App Rewards', [variation('QR', 300)]),
      id: 'I_absent',
      absent_at_location_ids: [LOC],
    };
    const here = { ...item('App Rewards', [variation('QR', 400)]), id: 'I_here' };
    expect(
      readRewardsConfig([archived, elsewhere, absent, here] as CatalogObject[], 'App Rewards', LOC),
    ).toEqual({ itemId: 'I_here', qrScanPoints: 4 });
    expect(
      readRewardsConfig([archived, elsewhere, absent] as CatalogObject[], 'App Rewards', LOC),
    ).toBeNull();
  });

  it('usa el precio de la location si tiene override; ignora variaciones ausentes en ella', () => {
    const config = readRewardsConfig(
      [
        item('App Rewards', [
          variation('QR scan', 1000, {
            item_variation_data: {
              name: 'QR scan',
              pricing_type: 'FIXED_PRICING',
              price_money: { amount: 1000, currency: 'USD' },
              location_overrides: [
                { location_id: 'OTHER', price_money: { amount: 9900, currency: 'USD' } },
                { location_id: LOC, price_money: { amount: 3000, currency: 'USD' } },
              ],
            },
          }),
          variation('Sign up', 7000, { present_at_all_locations: false }),
          variation('Per $1', 200, { absent_at_location_ids: [LOC] }),
        ]),
      ],
      'App Rewards',
      LOC,
    );
    expect(config).toEqual({ itemId: 'I_App Rewards', qrScanPoints: 30 });
  });
});

describe('aplicar el ítem al programa (TASK-052)', () => {
  const PANEL = {
    isEnabled: true,
    signupBonusPoints: 50,
    pointsPerCurrencyUnit: 1,
    qrScanPoints: 10,
    redemptionValueCents: 2,
    minPointsToRedeem: 100,
  };

  function fakeDb(row: Record<string, unknown> | null) {
    const create = jest.fn<() => Promise<unknown>>().mockResolvedValue({});
    const update = jest.fn<() => Promise<unknown>>().mockResolvedValue({});
    const db = {
      rewardProgram: {
        findFirst: jest.fn<() => Promise<unknown>>().mockResolvedValue(row),
        create,
        update,
      },
    };
    return { db: db as never, create, update };
  }

  it('ítem nunca visto (origen panel): no toca el programa, ni lo apaga', async () => {
    const { db, create, update } = fakeDb({ ...PANEL, configSource: 'panel' });
    expect(await applyRewardsConfig(db, 't1', null)).toEqual({
      enabled: true,
      updated: false,
      pending: true,
      changes: [],
    });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('sin fila ni ítem: no crea nada', async () => {
    const { db, create } = fakeDb(null);
    expect(await applyRewardsConfig(db, 't1', null)).toMatchObject({
      enabled: false,
      pending: true,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('la primera vez que aparece: pasa a Square y manda Square', async () => {
    const { db, update } = fakeDb({ ...PANEL, configSource: 'panel' });
    const applied = await applyRewardsConfig(db, 't1', { itemId: 'I', qrScanPoints: 30 });
    expect(applied).toMatchObject({ enabled: true, updated: true, pending: false });
    expect(update).toHaveBeenCalledWith({
      where: { tenantId: 't1' },
      data: {
        configSource: 'square',
        isEnabled: true,
        qrScanPoints: 30,
      },
    });
  });

  it('ítem creado solo con QR scan conserva puntos por $1, bono, valor del punto y mínimo', async () => {
    const { db, update } = fakeDb({ ...PANEL, configSource: 'panel' });
    await applyRewardsConfig(db, 't1', { itemId: 'I', qrScanPoints: 30 });
    const { data } = (update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0];
    expect(data).not.toHaveProperty('pointsPerCurrencyUnit');
    expect(data).not.toHaveProperty('signupBonusPoints');
    expect(data).not.toHaveProperty('redemptionValueCents');
    expect(data).not.toHaveProperty('minPointsToRedeem');
  });

  it('variación con precio $0 pone el valor en 0 (así se desactiva)', async () => {
    const { db, update } = fakeDb({ ...PANEL, configSource: 'square' });
    await applyRewardsConfig(db, 't1', { itemId: 'I', ...PANEL, signupBonusPoints: 0 });
    expect(update).toHaveBeenCalledWith({
      where: { tenantId: 't1' },
      data: { configSource: 'square', ...PANEL, signupBonusPoints: 0 },
    });
  });

  it('visto y luego borrado: el programa se apaga y conserva los valores', async () => {
    const { db, update } = fakeDb({ ...PANEL, configSource: 'square' });
    expect(await applyRewardsConfig(db, 't1', null)).toEqual({
      enabled: false,
      updated: true,
      pending: false,
      changes: ['isEnabled true→false'],
    });
    expect(update).toHaveBeenCalledWith({
      where: { tenantId: 't1' },
      data: { configSource: 'square', isEnabled: false },
    });
  });

  it('al crear la fila, una variación ignorada cuenta como 0 (no el default de la base)', async () => {
    const { db, create } = fakeDb(null);
    await applyRewardsConfig(db, 't1', {
      itemId: 'I',
      signupBonusPoints: 50,
      ignored: { redemptionValueCents: 'fuera de tope' },
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        tenantId: 't1',
        configSource: 'square',
        isEnabled: true,
        signupBonusPoints: 50,
        pointsPerCurrencyUnit: 0,
        qrScanPoints: 0,
        redemptionValueCents: 0,
        minPointsToRedeem: 0,
      },
    });
  });

  it('con fila, una variación ignorada conserva el valor guardado', async () => {
    const { db, update } = fakeDb({ ...PANEL, configSource: 'square' });
    await applyRewardsConfig(db, 't1', {
      itemId: 'I',
      ...PANEL,
      redemptionValueCents: undefined,
      ignored: { redemptionValueCents: 'fuera de tope' },
    });
    expect(update).not.toHaveBeenCalled();
  });
});
