import type { CatalogObject } from '@/modules/square/square-catalog';
import { isRewardsItem, readRewardsConfig, rewardsField } from '@/modules/square/square-rewards';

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

  it('variación faltante, de precio variable, negativa o borrada no cambia ese valor; la primera gana', () => {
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
    expect(config).toEqual({ itemId: 'I_App Rewards', qrScanPoints: 20 });
  });

  it('topes: 1000 puntos por $1', () => {
    const config = readRewardsConfig(
      [item('App Rewards', [variation('Per $1', 500_000)])],
      'App Rewards',
      LOC,
    );
    expect(config?.pointsPerCurrencyUnit).toBe(1000);
  });

  it('sin ítem o archivado → null (manda el panel)', () => {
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
