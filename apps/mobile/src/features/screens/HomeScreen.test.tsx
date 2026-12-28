import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Ionic from '@ionic/react';
import { render, screen } from '@testing-library/react';
import type { Location } from '../../api/types';
import { AppStateContext } from '../appStateContext';
import type { AppStateValue } from '../appStateContext';
import { resetLocationChoice } from '../locationChoice';
import { HomeScreen } from './HomeScreen';

interface SheetButton {
  text: string;
  disabled?: boolean;
  role?: string;
}

// Ionic's sheet needs a real browser; its buttons are what this screen decides.
vi.mock('@ionic/react', async (original) => ({
  ...(await original<typeof Ionic>()),
  IonActionSheet: ({ buttons }: { buttons: SheetButton[] }) => (
    <ul>
      {buttons.map((button) => (
        <li key={button.text} aria-disabled={button.disabled === true}>
          {button.text}
        </li>
      ))}
    </ul>
  ),
  IonAlert: () => null,
}));
vi.mock('../menu/useMenu', () => ({
  refreshMenu: vi.fn(),
  useMenu: () => ({ menu: undefined, loading: false, error: undefined, retry: vi.fn() }),
}));
vi.mock('../useAddToCart', () => ({ useAddToCart: () => vi.fn() }));

const place = (id: string, extra: Partial<Location> = {}): Location => ({
  id,
  name: id,
  address: '1 Main St',
  latitude: 0,
  longitude: 0,
  phone: null,
  openingHours: null,
  ...extra,
});

const renderHome = (locations: Location[]) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(locations), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  );
  const state = {
    cartCount: 0,
    favourites: [],
    toggleFavourite: vi.fn(),
    clearCart: vi.fn(),
  } as unknown as AppStateValue;
  render(
    <AppStateContext.Provider value={state}>
      <HomeScreen />
    </AppStateContext.Provider>,
  );
};

afterEach(() => {
  resetLocationChoice();
  vi.unstubAllGlobals();
});

describe('HomeScreen branch picker', () => {
  test('one open branch plus an announced one: opens, the announced one is disabled', async () => {
    renderHome([
      place('Beach'),
      place('New location', { acceptsOrders: false, address: 'To be defined' }),
    ]);
    expect(await screen.findByRole('button', { name: /Beach.*Choose a branch/ })).toBeVisible();
    expect(screen.getByText('New location · Coming soon')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Beach · 1 Main St')).toHaveAttribute('aria-disabled', 'false');
  });

  test('a paused branch with an address is not announced', async () => {
    renderHome([place('Beach'), place('Paused', { acceptsOrders: false })]);
    expect(await screen.findByText('Beach')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Choose a branch/ })).toBeNull();
    expect(screen.queryByText(/Coming soon/)).toBeNull();
  });
});
