import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(onCreateAccount).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^delete account$/i })).toBeInTheDocument();

    await waitFor(() => expect(calls).toContain('/api/tenant'));
    await act(async () => undefined);
    expect(screen.queryByText('Free drink')).toBeNull();
    expect(screen.queryByText('Points activity')).toBeNull();
    expect(calls.filter((path) => path.startsWith('/api/rewards'))).toEqual([]);
  });
});
