import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  RewardCatalogItem,
  RewardCustomerDetail,
  RewardCustomersPage,
  StaffRewards,
  TenantRole,
} from '@ventea/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { App, createQueryClient } from '@/app/App';
import { createApiClient } from '@/lib/api';
import { createSessionStore } from '@/lib/session';
import { createFakeApi, json, STAFF_SESSION } from '@/test/fixtures';
import { makeMenu, menuHandler } from '@/test/menu-fixtures';

import { actionKeys } from './api';
import { parseRate, programInput } from './ProgramCard';

const CUSTOMER_ID = '00000000-0000-4000-8000-00000000c001';
const REWARD_ID = '00000000-0000-4000-8000-00000000a001';

function makeRewards(): StaffRewards {
  return {
    currency: 'USD',
    program: {
      isEnabled: true,
      pointsPerCurrencyUnit: 1,
      redemptionValueCents: 1,
      minPointsToRedeem: 100,
      signupBonusPoints: 50,
      qrScanPoints: 0,
    },
    configSource: 'panel',
    squareItemName: null,
    squareItemPending: false,
    squareLastSyncAt: null,
    catalog: [
      {
        id: REWARD_ID,
        name: '$5 off',
        pointsCost: 500,
        kind: 'discount',
        menuItemId: null,
        discountCents: 500,
        isActive: true,
        menuItemName: null,
      },
    ],
  };
}

const customer = {
  id: CUSTOMER_ID,
  email: 'ana@example.com',
  firstName: 'Ana',
  lastName: 'Pérez',
  balance: 120,
  lifetimeEarned: 300,
  lastActivityAt: new Date('2026-10-01T15:00:00Z'),
};

function renderRewards({
  role = 'owner',
  failAdjustments = 0,
  adjustmentGate,
  rewards = {},
}: {
  /** Pisa campos de `GET /api/staff/rewards` (TASK-048: configuración en Square). */
  rewards?: Partial<StaffRewards>;
  role?: TenantRole;
  failAdjustments?: number;
  /** El POST del ajuste responde recién cuando se resuelve (envío en vuelo). */
  adjustmentGate?: Promise<void>;
} = {}) {
  const state = {
    rewards: { ...makeRewards(), ...rewards },
    menu: makeMenu(),
    detail: {
      customer,
      entries: [
        {
          id: '00000000-0000-4000-8000-00000000e001',
          points: 50,
          reason: 'signup_bonus',
          orderCode: null,
          rewardName: null,
          staffNote: null,
          staffName: null,
          createdAt: new Date('2026-09-01T15:00:00Z'),
        },
      ],
    } as RewardCustomerDetail,
  };
  const api = createFakeApi();
  const menu = menuHandler(state);
  api.setOverride(async (req) => {
    if (req.path === '/api/staff/rewards' && req.method === 'GET') return json(state.rewards);
    if (req.path === '/api/staff/rewards/program' && req.method === 'PUT') {
      state.rewards = { ...state.rewards, program: req.body as StaffRewards['program'] };
      return json(state.rewards);
    }
    if (req.path === '/api/staff/rewards/catalog' && req.method === 'POST') {
      const created = {
        ...(req.body as object),
        id: '00000000-0000-4000-8000-00000000a002',
        menuItemId: null,
        menuItemName: null,
      } as RewardCatalogItem;
      state.rewards = { ...state.rewards, catalog: [...state.rewards.catalog, created] };
      return json(created, 201);
    }
    if (req.path === '/api/staff/rewards/customers') {
      const page: RewardCustomersPage = {
        items: req.query.get('q') === 'zzz' ? [] : [customer],
        total: req.query.get('q') === 'zzz' ? 0 : 1,
        page: 1,
        pageSize: 20,
      };
      return json(page);
    }
    if (req.path === `/api/staff/rewards/customers/${CUSTOMER_ID}`) return json(state.detail);
    if (req.path === `/api/staff/rewards/customers/${CUSTOMER_ID}/adjustments`) {
      if (adjustmentGate) await adjustmentGate;
      if (failAdjustments-- > 0) {
        return json({ statusCode: 503, message: 'No disponible', error: 'Unavailable' }, 503);
      }
      const body = req.body as { points: number; reason: string };
      state.detail = {
        customer: {
          ...state.detail.customer,
          balance: state.detail.customer.balance + body.points,
        },
        entries: [
          {
            id: '00000000-0000-4000-8000-00000000e002',
            points: body.points,
            reason: 'manual_adjustment',
            orderCode: null,
            rewardName: null,
            staffNote: body.reason,
            staffName: 'Marta López',
            createdAt: new Date('2026-10-09T15:00:00Z'),
          },
          ...state.detail.entries,
        ],
      };
      return json(state.detail, 201);
    }
    return menu(req);
  });
  const session = createSessionStore(null);
  session.set({ ...STAFF_SESSION, staff: { ...STAFF_SESSION.staff, role } });
  const client = createApiClient({ session, fetch: api.fetch });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  window.history.pushState({}, '', '/admin/rewards');
  render(<App services={{ client, session }} queryClient={queryClient} />);
  return { api, state };
}

afterEach(() => {
  document.title = '';
});

describe('parseRate / programInput', () => {
  it('hasta 2 decimales, coma o punto, de 0 a 1000', () => {
    expect(parseRate('1')).toBe(1);
    expect(parseRate('0,5')).toBe(0.5);
    expect(parseRate('2.25')).toBe(2.25);
    expect(parseRate('1.234')).toBeNull();
    expect(parseRate('1001')).toBeNull();
    expect(parseRate('-1')).toBeNull();
  });

  it('montos en centavos y enteros', () => {
    expect(
      programInput({
        isEnabled: true,
        pointsPerCurrencyUnit: '1.5',
        redemptionValue: '0.05',
        minPointsToRedeem: '100',
        signupBonusPoints: '0',
        qrScanPoints: '25',
      }),
    ).toEqual({
      input: {
        isEnabled: true,
        pointsPerCurrencyUnit: 1.5,
        redemptionValueCents: 5,
        minPointsToRedeem: 100,
        signupBonusPoints: 0,
        qrScanPoints: 25,
      },
    });
    expect(
      programInput({
        isEnabled: true,
        pointsPerCurrencyUnit: 'x',
        redemptionValue: '0.05',
        minPointsToRedeem: '1.5',
        signupBonusPoints: '0',
        qrScanPoints: '-5',
      }),
    ).toEqual({
      errors: { pointsPerCurrencyUnit: true, minPointsToRedeem: true, qrScanPoints: true },
    });
  });
});

describe('actionKeys', () => {
  it('misma clave al reintentar el mismo envío; nueva con otros datos o tras un éxito', () => {
    const keys = actionKeys();
    const first = keys.keyFor({ points: 5 });
    expect(keys.keyFor({ points: 5 })).toBe(first);
    const other = keys.keyFor({ points: 6 });
    expect(other).not.toBe(first);
    keys.done();
    expect(keys.keyFor({ points: 6 })).not.toBe(other);
  });
});

describe('Puntos', () => {
  it('solo el dueño: el gerente vuelve a pedidos y no ve el enlace', async () => {
    renderRewards({ role: 'manager' });
    expect(await screen.findByRole('heading', { name: 'Orders' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Rewards' })).toBeNull();
  });

  it('guarda el programa con números y apagarlo avisa', async () => {
    const { api } = renderRewards();
    const rate = (await screen.findByLabelText(/Points per/)) as HTMLInputElement;
    expect(rate.value).toBe('1');
    fireEvent.change(rate, { target: { value: '1.234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/Enter a number from 0 to 1000/)).toBeTruthy();
    expect(api.count('PUT', '/api/staff/rewards/program')).toBe(0);

    fireEvent.change(rate, { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Points for scanning the counter QR'), {
      target: { value: '50' },
    });
    fireEvent.click(screen.getByRole('switch', { name: 'Loyalty program' }));
    expect(screen.getByText(/With the program off/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Program saved/)).toBeTruthy();
    expect(api.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      isEnabled: false,
      pointsPerCurrencyUnit: 2,
      redemptionValueCents: 1,
      minPointsToRedeem: 100,
      signupBonusPoints: 50,
      qrScanPoints: 50,
    });
    // La app (GET /api/tenant) se recarga para reflejarlo.
    await waitFor(() => expect(api.count('GET', '/api/tenant')).toBeGreaterThan(1));
  });

  it('con Square conectado: la tarjeta del programa es 100 % solo lectura y sin guardar (TASK-052)', async () => {
    const { api } = renderRewards({
      rewards: { configSource: 'square', squareItemName: 'App Rewards' },
    });
    const card = (await screen.findByRole('heading', { name: 'Program' })).closest('form')!;
    for (const input of within(card).getAllByRole('textbox')) {
      expect((input as HTMLInputElement).readOnly).toBe(true);
    }
    expect(within(card).getAllByRole('textbox')).toHaveLength(5);
    const toggle = within(card).getByRole('switch', { name: 'Loyalty program' });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(within(card).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Discard' })).toBeNull();

    expect(
      within(card).getByText(
        /Points are set up in Square, item “App Rewards”: this card is read-only/,
      ),
    ).toBeTruthy();
    expect(within(card).getByText(/on while “App Rewards” exists, isn’t archived/)).toBeTruthy();
    const variations = within(card)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(variations).toEqual([
      '“Sign up”: sign-up bonus. $50.00 = 50 points.',
      '“Per $1”: points per $1 spent. $1.50 = 1.5 points.',
      '“QR scan”: points for the counter QR. $25.00 = 25 points.',
      '“Point value”: value of 1 point at checkout. $0.01 = each point is worth $0.01 (up to $1.00). Without it, customers can’t pay with points.',
      '“Min redeem”: minimum points to pay with points. $100.00 = 100 points.',
    ]);

    fireEvent.submit(card);
    expect(api.calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(within(card).queryByText(/doesn’t have the item/)).toBeNull();
    expect(within(card).queryByText(/Last Square sync/)).toBeNull();
  });

  it('con Square conectado y sin «App Rewards» todavía: valores vigentes, pide crear el ítem y dice el último sync (TASK-052)', async () => {
    const { api } = renderRewards({
      rewards: {
        configSource: 'square',
        squareItemName: 'App Rewards',
        squareItemPending: true,
        squareLastSyncAt: new Date('2026-12-18T15:04:00Z'),
      },
    });
    const card = (await screen.findByRole('heading', { name: 'Program' })).closest('form')!;
    expect(
      (within(card).getByLabelText('Minimum points to pay with points') as HTMLInputElement).value,
    ).toBe('100');
    for (const input of within(card).getAllByRole('textbox')) {
      expect((input as HTMLInputElement).readOnly).toBe(true);
    }
    expect(within(card).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(
      within(card).getByText(
        /doesn’t have the item “App Rewards” yet: the values below are still in effect.*To change the points, create the item “App Rewards” in Square with these variations/,
      ),
    ).toBeTruthy();
    expect(within(card).queryByText(/this card is read-only/)).toBeNull();
    expect(within(card).getAllByRole('listitem')).toHaveLength(5);
    expect(within(card).getByText(/^Last Square sync: .*2026/)).toBeTruthy();
    fireEvent.submit(card);
    expect(api.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('el aviso del último sync termina con un solo punto en español y en inglés', async () => {
    for (const lang of ['es', 'en']) {
      window.localStorage.setItem('ventea.admin.lang', lang);
      renderRewards({
        rewards: {
          configSource: 'square',
          squareItemName: 'App Rewards',
          squareItemPending: true,
          squareLastSyncAt: new Date('2026-12-18T15:04:00Z'),
        },
      });
      const text = (await screen.findByText(/(Último sync con Square|Last Square sync):/))
        .textContent!;
      expect(text.endsWith('.')).toBe(true);
      expect(text.endsWith('..')).toBe(false);
      cleanup();
    }
    window.localStorage.removeItem('ventea.admin.lang');
  });

  it('sin Square: todo se edita y no hay aviso de Square', async () => {
    renderRewards();
    const card = (await screen.findByRole('heading', { name: 'Program' })).closest('form')!;
    for (const input of within(card).getAllByRole('textbox')) {
      expect((input as HTMLInputElement).readOnly).toBe(false);
    }
    expect(
      (within(card).getByRole('switch', { name: 'Loyalty program' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(within(card).getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(within(card).queryByText(/set up in Square/)).toBeNull();
  });

  it('crea una recompensa de descuento desde el panel lateral', async () => {
    const { api } = renderRewards();
    const catalog = (await screen.findByRole('heading', { name: 'Rewards catalog' })).closest(
      'article',
    )!;
    expect(within(catalog).getByText('$5 off')).toBeTruthy();
    expect(within(catalog).getByText('500 points')).toBeTruthy();
    fireEvent.click(within(catalog).getByRole('button', { name: /New reward/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New reward' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Give the reward a name.')).toBeTruthy();
    expect(within(dialog).getByText('Choose the product the customer gets.')).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Café gratis' } });
    fireEvent.change(within(dialog).getByLabelText('Cost in points'), { target: { value: '80' } });
    fireEvent.click(within(dialog).getByLabelText('Fixed discount'));
    fireEvent.change(within(dialog).getByLabelText(/Discount/), { target: { value: '1,50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('“Café gratis” saved.')).toBeTruthy();
    expect(api.calls.find((c) => c.method === 'POST')!.body).toEqual({
      name: 'Café gratis',
      pointsCost: 80,
      isActive: true,
      kind: 'discount',
      discountCents: 150,
    });
  });

  it('ajuste manual: valida saldo y motivo, y queda en el historial con el autor', async () => {
    const { api } = renderRewards();
    fireEvent.click(await screen.findByRole('button', { name: 'Manage points of Ana Pérez' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ana Pérez' });
    expect(await within(dialog).findByText('Sign-up bonus')).toBeTruthy();

    fireEvent.click(within(dialog).getByLabelText('Remove'));
    fireEvent.change(within(dialog).getByLabelText('Points'), { target: { value: '500' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(within(dialog).getByText('The customer has 120 points.')).toBeTruthy();
    expect(within(dialog).getByText(/Write a reason/)).toBeTruthy();
    expect(api.calls.some((c) => c.path.endsWith('/adjustments'))).toBe(false);

    fireEvent.change(within(dialog).getByLabelText('Points'), { target: { value: '20' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Pedido duplicado' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await within(dialog).findByText('Adjustment saved.')).toBeTruthy();
    expect(api.calls.find((c) => c.path.endsWith('/adjustments'))!.body).toEqual({
      points: -20,
      reason: 'Pedido duplicado',
    });
    // Cada envío lleva su Idempotency-Key (un reintento por timeout no duplica el ajuste).
    expect(
      api.calls.find((c) => c.path.endsWith('/adjustments'))!.headers['idempotency-key'],
    ).toMatch(/^[0-9a-f-]{36}$/);
    expect(within(dialog).getByText('Pedido duplicado')).toBeTruthy();
    expect(within(dialog).getByText(/by Marta López/)).toBeTruthy();
    expect(within(dialog).getByText('-20')).toBeTruthy();
    // El canje del catálogo (500) no alcanza con 100 puntos: la opción queda deshabilitada.
    const option = within(dialog).getByRole('option', { name: /\$5 off/ }) as HTMLOptionElement;
    expect(option.disabled).toBe(true);
  });

  it('la clave de un ajuste fallido sobrevive a cerrar y reabrir el cajón (mismos datos)', async () => {
    const { api } = renderRewards({ failAdjustments: 1 });
    const adjustOnce = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Manage points of Ana Pérez' }));
      const dialog = await screen.findByRole('dialog', { name: 'Ana Pérez' });
      fireEvent.change(within(dialog).getByLabelText('Points'), { target: { value: '15' } });
      fireEvent.change(within(dialog).getByLabelText('Reason'), {
        target: { value: 'Compensación' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
      return dialog;
    };
    const keys = () =>
      api.calls
        .filter((c) => c.path.endsWith('/adjustments'))
        .map((c) => c.headers['idempotency-key']);

    // Primer intento: falla (pudo haber llegado). El dueño cierra el cajón.
    const first = await adjustOnce();
    await waitFor(() => expect(keys()).toHaveLength(1));
    await waitFor(() =>
      expect(
        (within(first).getByRole('button', { name: 'Save adjustment' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.keyDown(first, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ana Pérez' })).toBeNull());

    // Reabre y reintenta lo mismo: la misma clave (la API no lo duplica).
    const second = await adjustOnce();
    expect(await within(second).findByText('Adjustment saved.')).toBeTruthy();
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('un ajuste que termina con el cajón desmontado libera su clave: el mismo ajuste otra vez lleva otra', async () => {
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const { api } = renderRewards({ adjustmentGate: gate });
    const adjust = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Manage points of Ana Pérez' }));
      const dialog = await screen.findByRole('dialog', { name: 'Ana Pérez' });
      fireEvent.change(within(dialog).getByLabelText('Points'), { target: { value: '7' } });
      fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Regalo' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
      return dialog;
    };
    const go = (path: string) =>
      act(() => {
        window.history.pushState({}, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    const keys = () =>
      api.calls
        .filter((c) => c.path.endsWith('/adjustments'))
        .map((c) => c.headers['idempotency-key']);

    await adjust();
    await waitFor(() => expect(keys()).toHaveLength(1));
    // Atrás del navegador con el envío en vuelo: el cajón se desmonta.
    go('/admin/orders');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ana Pérez' })).toBeNull());
    answer(); // el ajuste sale bien sin nadie mirando
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path.endsWith('/adjustments'))).toHaveLength(1),
    );
    await act(async () => {
      await gate;
    });

    go('/admin/rewards');
    const second = await adjust();
    expect(await within(second).findByText('Adjustment saved.')).toBeTruthy();
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('rewards_manager: gestiona catálogo y saldos, no las reglas ni otra pantalla', async () => {
    const { api } = renderRewards({ role: 'rewards_manager' });
    fireEvent.click(await screen.findByRole('button', { name: 'Manage points of Ana Pérez' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ana Pérez' });
    expect(await within(dialog).findByText('+50')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Points'), { target: { value: '30' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Courtesy' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await within(dialog).findByText('Adjustment saved.')).toBeTruthy();

    expect(screen.getByRole('button', { name: 'New reward' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit $5 off' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete $5 off' })).toBeTruthy();

    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('Sign-up bonus') as HTMLInputElement).readOnly).toBe(true);
    expect(screen.queryByLabelText('Points for scanning the counter QR')).toBeNull();
    const nav = document.querySelector('.sidebar__nav')!;
    expect([...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/admin/rewards',
    ]);
    const others = api.calls.filter(
      (c) =>
        c.path !== '/api/tenant' &&
        !c.path.startsWith('/api/staff/rewards') &&
        !(c.method === 'GET' && c.path === '/api/staff/menu'),
    );
    expect(others).toEqual([]);

    for (const path of ['/admin/orders', '/admin/menu', '/admin/team', '/admin/rewards/qr']) {
      act(() => {
        window.history.pushState({}, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await waitFor(() => expect(window.location.pathname).toBe('/admin/rewards'));
    }
  });

  it('búsqueda sin resultados', async () => {
    renderRewards();
    const search = await screen.findByLabelText('Search by name or email');
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(await screen.findByText('No customers match “zzz”.')).toBeTruthy();
  });
});
