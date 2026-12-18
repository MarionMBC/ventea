import { render, screen, within } from '@testing-library/react';
import type { RewardQr } from '@ventea/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { App, createQueryClient } from '@/app/App';
import { createApiClient } from '@/lib/api';
import { createSessionStore } from '@/lib/session';
import { createFakeApi, json, STAFF_SESSION } from '@/test/fixtures';

import { qrPath } from './CounterQrPage';

const TOKEN = 'VQ1.29999999.AbCdEfGhIjKlMnOpQrStUv';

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
      windowSeconds: 60,
    });
    const image = await screen.findByRole('img', { name: 'QR code to earn points in the app' });
    expect(image.getAttribute('data-token')).toBe(TOKEN);
    expect(screen.getByText('Scan with our app and earn 50 points')).toBeTruthy();
    expect(screen.getByText(/The code changes every minute/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
    expect(document.title).toBe('Counter QR · Ventea');
    expect(api.count('GET', '/api/staff/rewards/qr')).toBe(1);

    // El staff común tiene la sección en el menú (Puntos sigue siendo solo del dueño).
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Counter QR' })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: 'Rewards' })).toBeNull();
  });

  it('apagado: al staff le dice que lo active el dueño, sin QR', async () => {
    renderQr({ enabled: false });
    expect(await screen.findByText('The counter QR is off')).toBeTruthy();
    expect(screen.getByText('Ask the owner to turn it on in Rewards.')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Go to Rewards' })).toBeNull();
  });

  it('apagado: al dueño lo lleva a Puntos', async () => {
    renderQr({ enabled: false }, 'owner');
    const link = await screen.findByRole('link', { name: 'Go to Rewards' });
    expect(link.getAttribute('href')).toBe('/admin/rewards');
  });
});
