import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AuthValue } from '../auth/authContext';
import { AuthContext } from '../auth/authContext';
import { ApiError } from '../../api/client';
import { ProfileScreen } from './ProfileScreen';

/* No network: the profile's reads (`/api/me`, tenant, points) never answer. */
const renderProfile = (
  signOut: AuthValue['signOut'],
  onSignedOut = vi.fn(),
  deleteAccount: AuthValue['deleteAccount'] = vi.fn(),
  onAccountDeleted = vi.fn(),
) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
  const auth: AuthValue = {
    customer: {
      id: 'c-1',
      email: 'ana@example.test',
      firstName: 'Ana',
      lastName: null,
      phone: null,
    },
    isAuthenticated: true,
    signIn: vi.fn(),
    signUp: vi.fn(),
    continueAsGuest: vi.fn(),
    signInWithProvider: vi.fn(),
    signOut,
    deleteAccount,
    updateCustomer: vi.fn(),
  };
  render(
    <AuthContext.Provider value={auth}>
      <ProfileScreen onSignedOut={onSignedOut} onAccountDeleted={onAccountDeleted} />
    </AuthContext.Provider>,
  );
  return { onSignedOut, onAccountDeleted };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ProfileScreen sign-out', () => {
  test('shows a busy, disabled row while the device is forgotten (up to ~3 s)', async () => {
    let finish: () => void = () => undefined;
    const signOut = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { onSignedOut } = renderProfile(signOut);

    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    const row = screen.getByRole('button', { name: /signing out/i });
    expect(row).toHaveProperty('disabled', true);
    expect(row.getAttribute('aria-busy')).toBe('true');
    expect(row.querySelector('.vt-spinner')).not.toBeNull();

    fireEvent.click(row); // a second tap does not start a second clean-up
    expect(signOut).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });
});

describe('ProfileScreen account deletion', () => {
  test('asks first, deletes on confirmation and reports back', async () => {
    const deleteAccount = vi.fn(() => Promise.resolve());
    const { onAccountDeleted } = renderProfile(vi.fn(), vi.fn(), deleteAccount);

    fireEvent.click(screen.getByRole('button', { name: /^delete account$/i }));
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(screen.getByText('Delete your account?')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
    });
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(onAccountDeleted).toHaveBeenCalledTimes(1);
  });

  test('an order in progress (409) is explained and nothing is reported', async () => {
    const deleteAccount = vi.fn(() => Promise.reject(new ApiError(409, 'conflict')));
    const { onAccountDeleted } = renderProfile(vi.fn(), vi.fn(), deleteAccount);

    fireEvent.click(screen.getByRole('button', { name: /^delete account$/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
    });
    expect(screen.getByText(/you have an order in progress/i)).toBeInTheDocument();
    expect(onAccountDeleted).not.toHaveBeenCalled();
  });
});

describe('ProfileScreen of a guest (TASK-047)', () => {
  const guest = {
    id: 'g-1',
    email: 'leo@example.test',
    firstName: 'Leo',
    lastName: null,
    phone: null,
    isGuest: true,
  };

  test('says it is a guest, offers «Create account», keeps sign out and delete, no points', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://localhost').pathname;
        calls.push(path);
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        if (path === '/api/me') return json(guest);
        if (path === '/api/orders') return json([]);
        if (path === '/api/tenant') {
          return json({
            slug: 'demo',
            name: 'Demo',
            currency: 'USD',
            branding: { primaryColor: '#000', secondaryColor: '#fff', logoUrl: null },
            rewardProgram: {
              isEnabled: true,
              pointsPerCurrencyUnit: 1,
              redemptionValueCents: 1,
              minPointsToRedeem: 100,
              signupBonusPoints: 0,
            },
            rewards: [
              {
                id: 'r-1',
                name: 'Free drink',
                pointsCost: 100,
                kind: 'item',
                menuItemId: null,
                discountCents: null,
              },
            ],
          });
        }
        return new Promise<Response>(() => undefined);
      }),
    );
    const onCreateAccount = vi.fn();
    const auth: AuthValue = {
      customer: guest,
      isAuthenticated: true,
      signIn: vi.fn(),
      signUp: vi.fn(),
      continueAsGuest: vi.fn(),
      signInWithProvider: vi.fn(),
      signOut: vi.fn(),
      deleteAccount: vi.fn(),
      updateCustomer: vi.fn(),
    };
    render(
      <AuthContext.Provider value={auth}>
        <ProfileScreen onCreateAccount={onCreateAccount} />
      </AuthContext.Provider>,
    );

    expect(screen.getByText('You are ordering as a guest')).toBeInTheDocument();
    expect(screen.getByText('leo@example.test')).toBeInTheDocument();
    /* No order in progress (the orders list answered empty): straight to the sign-up. */
    await waitFor(() => expect(calls).toContain('/api/orders'));
    await act(async () => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(onCreateAccount).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Leave your guest session?')).toBeNull();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^delete account$/i })).toBeInTheDocument();

    await waitFor(() => expect(calls).toContain('/api/tenant'));
    await act(async () => undefined);
    expect(screen.queryByText('Free drink')).toBeNull();
    expect(screen.queryByText('Points activity')).toBeNull();
    expect(calls.filter((path) => path.startsWith('/api/rewards'))).toEqual([]);
  });
});

describe('ProfileScreen of a guest leaving the session (TASK-047)', () => {
  const guest = {
    id: 'g-1',
    email: 'leo@example.test',
    firstName: 'Leo',
    lastName: null,
    phone: null,
    isGuest: true,
  };

  /** `orders`: what `/api/orders` answers; `'pending'` never answers, `'error'` fails. */
  const renderGuest = (
    orders: { status: string }[] | Promise<{ status: string }[]> | 'pending' | 'error',
  ) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input), 'http://localhost').pathname;
        if (path === '/api/orders' && orders === 'error') {
          return new Response(JSON.stringify({ message: 'boom' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (path === '/api/orders' && typeof orders === 'object') {
          const list = await orders;
          return new Response(
            JSON.stringify(list.map((order, i) => ({ id: `o-${i}`, ...order }))),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Promise<Response>(() => undefined);
      }),
    );
    const onCreateAccount = vi.fn();
    const onSignedOut = vi.fn();
    const signOut = vi.fn(() => Promise.resolve());
    const auth: AuthValue = {
      customer: guest,
      isAuthenticated: true,
      signIn: vi.fn(),
      signUp: vi.fn(),
      continueAsGuest: vi.fn(),
      signInWithProvider: vi.fn(),
      signOut,
      deleteAccount: vi.fn(),
      updateCustomer: vi.fn(),
    };
    render(
      <AuthContext.Provider value={auth}>
        <ProfileScreen onCreateAccount={onCreateAccount} onSignedOut={onSignedOut} />
      </AuthContext.Provider>,
    );
    return { onCreateAccount, onSignedOut, signOut };
  };

  const warning = () => {
    const title = screen.getByText('Leave your guest session?');
    const alert = title.closest('.vt-alert');
    if (!(alert instanceof HTMLElement)) throw new Error('warning not found');
    return within(alert);
  };

  test.each(['pending_payment', 'confirmed', 'preparing', 'ready'])(
    '«Create account» with an order %s warns first and goes on only when confirmed',
    async (status) => {
      const { onCreateAccount } = renderGuest([{ status: 'completed' }, { status }]);
      await act(async () => undefined);

      fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect(onCreateAccount).not.toHaveBeenCalled();
      expect(
        warning().getByText(/You have an order in progress\. If you continue, this device stops/),
      ).toBeInTheDocument();

      fireEvent.click(warning().getByRole('button', { name: 'Create account' }));
      expect(onCreateAccount).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Leave your guest session?')).toBeNull();
    },
  );

  test('«Stay as a guest» closes the warning without leaving', async () => {
    const { onCreateAccount, signOut } = renderGuest([{ status: 'ready' }]);
    await act(async () => undefined);

    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    expect(warning().getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    fireEvent.click(warning().getByRole('button', { name: 'Stay as a guest' }));

    expect(screen.queryByText('Leave your guest session?')).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
    expect(onCreateAccount).not.toHaveBeenCalled();
  });

  test('sign out with an order in progress is confirmed first', async () => {
    const { signOut, onSignedOut } = renderGuest([{ status: 'preparing' }]);
    await act(async () => undefined);

    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    expect(signOut).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(warning().getByRole('button', { name: /sign out/i }));
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  test('only finished orders: sign out goes straight on', async () => {
    const { signOut } = renderGuest([{ status: 'completed' }, { status: 'cancelled' }]);
    await act(async () => undefined);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    });
    expect(screen.queryByText('Leave your guest session?')).toBeNull();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  test.each(['pending', 'error'] as const)(
    'orders unknown (%s): asks first, saying it could not check',
    async (orders) => {
      const { onCreateAccount } = renderGuest(orders);
      await act(async () => undefined);

      fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect(onCreateAccount).not.toHaveBeenCalled();
      expect(warning().getByText(/We could not check your orders/)).toBeInTheDocument();
    },
  );

  test('the warning keeps its «could not check» text when orders arrive later with none active', async () => {
    let resolveOrders: (orders: { status: string }[]) => void = () => undefined;
    renderGuest(new Promise((resolve) => (resolveOrders = resolve)));
    await act(async () => undefined);

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(warning().getByText(/We could not check your orders/)).toBeInTheDocument();

    await act(async () => resolveOrders([{ status: 'completed' }]));
    expect(warning().getByText(/We could not check your orders/)).toBeInTheDocument();
    expect(screen.queryByText(/You have an order in progress/)).toBeNull();
  });
});
