import { render, screen, within } from '@testing-library/react';
import type { RewardQr } from '@ventea/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { App, createQueryClient } from '@/app/App';
import { createApiClient } from '@/lib/api';
import { createSessionStore } from '@/lib/session';
import { createFakeApi, json, STAFF_SESSION } from '@/test/fixtures';

import { counterQrRefetchMs, isCounterQrStale } from './api';
import { qrPath } from './CounterQrPage';

// Forma de un token real (VQ1.<ventana>.<firma>) con una firma de mentira legible.
const TOKEN = 'VQ1.29999999.fake-signature';

function renderQr(qr: RewardQr, role: 'owner' | 'manager' | 'staff' = 'staff') {
  const api = createFakeApi();
  api.setOverride(async (req) => {
    if (req.path === '/api/staff/rewards/qr' && req.method === 'GET') return json(qr);
    return undefined;
  });
  const session = createSessionStore(null);
  session.set({ ...STAFF_SESSION, staff: { ...STAFF_SESSION.staff, role } });
  const client = createApiClient({ session, fetch: api.fetch });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  window.history.pushState({}, '', '/admin/rewards/qr');
  render(<App services={{ client, session }} queryClient={queryClient} />);
  return { api };
}

afterEach(() => {
  document.title = '';
});

describe('qrPath', () => {
  it('dibuja los módulos oscuros de un QR legible (≥ 21 módulos)', () => {
    const { size, d } = qrPath(TOKEN);
    expect(size).toBeGreaterThanOrEqual(21);
    expect(d).toMatch(/^M\d+ \d+h1v1h-1z/);
    // Distinto texto, distinto dibujo.
    expect(qrPath(`${TOKEN}x`).d).not.toBe(d);
  });
});

describe('QR del mostrador (TASK-048)', () => {
  it('cualquier staff lo ve: el QR con el token vigente y los puntos', async () => {
    const { api } = renderQr({
      enabled: true,
      token: TOKEN,
      points: 50,
      expiresAt: new Date(Date.now() + 30_000),
      expiresInMs: 30_000,
      windowSeconds: 30,
    });
    const image = await screen.findByRole('img', { name: 'QR code to earn points in the app' });
    expect(image.getAttribute('data-token')).toBe(TOKEN);
    expect(screen.getByText('Scan with our app and earn 50 points')).toBeTruthy();
    expect(screen.getByText(/The code changes every 30 seconds/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
    expect(document.title).toBe('Counter QR · Ventea');
    expect(api.count('GET', '/api/staff/rewards/qr')).toBe(1);

    // El staff común tiene la sección en el menú (Puntos sigue siendo solo del dueño).
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Counter QR' })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: 'Rewards' })).toBeNull();
  });

  it('apagado: al staff le dice que lo active el dueño, sin QR', async () => {
    renderQr({ enabled: false, squareItemName: null });
    expect(await screen.findByText('The counter QR is off')).toBeTruthy();
    expect(screen.getByText('Ask the owner to turn it on in Rewards.')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Go to Rewards' })).toBeNull();
  });

  it('apagado: al dueño lo lleva a Puntos', async () => {
    renderQr({ enabled: false, squareItemName: null }, 'owner');
    const link = await screen.findByRole('link', { name: 'Go to Rewards' });
    expect(link.getAttribute('href')).toBe('/admin/rewards');
    expect(screen.getByText(/Set “Points for scanning the counter QR” in Rewards/)).toBeTruthy();
  });

  it('apagado con los puntos en Square: el texto apunta al ítem de Square, no a Puntos', async () => {
    renderQr({ enabled: false, squareItemName: 'App Rewards' }, 'owner');
    expect(
      await screen.findByText(/set the price of the “QR scan” variation of the item “App Rewards”/),
    ).toBeTruthy();
    expect(screen.queryByText(/Set “Points for scanning the counter QR” in Rewards/)).toBeNull();
  });

  it('apagado con los puntos en Square: al staff le dice que el dueño los defina en Square', async () => {
    renderQr({ enabled: false, squareItemName: 'App Rewards' });
    expect(
      await screen.findByText('Ask the owner to set the QR points in Square (item “App Rewards”).'),
    ).toBeTruthy();
  });
});

describe('QR vencido (TASK-048, review ronda 2)', () => {
  const qr = {
    enabled: true as const,
    token: TOKEN,
    points: 5,
    expiresAt: new Date(0),
    expiresInMs: 10_000,
    windowSeconds: 30,
  };

  it('isCounterQrStale: vigente, vencido por tiempo (con gracia) o con el refresco fallido', () => {
    expect(isCounterQrStale(qr, 1_000, 1_000 + 11_999, false)).toBe(false);
    expect(isCounterQrStale(qr, 1_000, 1_000 + 12_000, false)).toBe(true);
    expect(isCounterQrStale(qr, 1_000, 1_001, true)).toBe(true);
    expect(isCounterQrStale({ enabled: false, squareItemName: null }, 0, 99_999, true)).toBe(false);
    expect(isCounterQrStale(undefined, 0, 99_999, true)).toBe(false);
  });

  it('si el refresco falla, oculta el QR viejo y avisa que el código no está vigente', async () => {
    const api = createFakeApi();
    let calls = 0;
    api.setOverride(async (req) => {
      if (req.path !== '/api/staff/rewards/qr') return undefined;
      calls += 1;
      if (calls === 1) return json({ ...qr, expiresInMs: 1_000, expiresAt: new Date() });
      return json({ error: 'down' }, 503);
    });
    const session = createSessionStore(null);
    session.set(STAFF_SESSION);
    const client = createApiClient({ session, fetch: api.fetch });
    const queryClient = createQueryClient();
    queryClient.setDefaultOptions({ queries: { retry: false } });
    window.history.pushState({}, '', '/admin/rewards/qr');
    render(<App services={{ client, session }} queryClient={queryClient} />);

    expect(await screen.findByRole('img', { name: /QR code/ })).toBeTruthy();
    expect(
      await screen.findByText(
        'No connection: the code is no longer valid. Retrying…',
        {},
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull();
  });
});

describe('counterQrRefetchMs', () => {
  it('usa el tiempo que queda según el servidor, no el reloj de la tablet', () => {
    // Aunque `expiresAt` diga otra cosa (tablet con la hora mal), manda `expiresInMs`.
    const qr = {
      enabled: true as const,
      token: TOKEN,
      points: 5,
      expiresAt: new Date(0),
      expiresInMs: 12_000,
      windowSeconds: 30,
    };
    expect(counterQrRefetchMs(qr)).toBe(12_250);
    expect(counterQrRefetchMs({ ...qr, expiresInMs: 0 })).toBe(1_000);
  });

  it('apagado o sin datos: vuelve a mirar cada 30 s', () => {
    expect(counterQrRefetchMs({ enabled: false, squareItemName: null })).toBe(30_000);
    expect(counterQrRefetchMs(undefined)).toBe(30_000);
  });
});
