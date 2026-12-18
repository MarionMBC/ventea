import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { deleteMe, guestCheckout } from '../../api/endpoints';
import type * as Endpoints from '../../api/endpoints';
import { sessionStore } from '../../api/session';
import { push } from '../../native/push';
import { AuthProvider } from './AuthProvider';
import { useAuth } from './authContext';

/* The push controller is replaced so the test controls when the device
   clean-up finishes. */
const pending: { resolve: () => void } = { resolve: () => undefined };
vi.mock('../../native/push', () => ({
  push: {
    afterSignIn: vi.fn(async () => undefined),
    afterAccountDeleted: vi.fn(async () => undefined),
    beforeSignOut: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pending.resolve = resolve;
        }),
    ),
  },
}));

vi.mock('../../api/endpoints', async (importOriginal) => ({
  ...(await importOriginal<typeof Endpoints>()),
  deleteMe: vi.fn(async () => undefined),
  guestCheckout: vi.fn(async () => ({
    accessToken: 'ga',
    refreshToken: 'gr',
    customer: {
      id: 'g-1',
      email: 'leo@example.test',
      firstName: 'Leo',
      lastName: null,
      phone: null,
      isGuest: true,
    },
  })),
}));

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

afterEach(() => sessionStore.clear('signed-out'));

describe('sign-out', () => {
  test('waits for the device to be forgotten before clearing the session', async () => {
    sessionStore.set({
      accessToken: 'a',
      refreshToken: 'r',
      customer: { id: 'c-1', email: 'a@b.test', firstName: null, lastName: null, phone: null },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });

    let done = false;
    act(() => {
      void result.current.signOut().then(() => {
        done = true;
      });
    });

    /* The DELETE /api/devices is still in flight: the session must exist for it. */
    expect(sessionStore.get()).not.toBeNull();
    expect(done).toBe(false);

    await act(async () => {
      pending.resolve();
    });

    expect(sessionStore.get()).toBeNull();
    expect(done).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
  });
});

describe('delete account', () => {
  const signIn = () =>
    sessionStore.set({
      accessToken: 'a',
      refreshToken: 'r',
      customer: { id: 'c-2', email: 'd@b.test', firstName: null, lastName: null, phone: null },
    });

  test('clears the local push state and the session', async () => {
    signIn();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => result.current.deleteAccount());
    expect(push.afterAccountDeleted).toHaveBeenCalled();
    expect(sessionStore.get()).toBeNull();
  });

  test('a 404 (e.g. brand suspended) is not taken as deleted: the session stays', async () => {
    vi.mocked(deleteMe).mockRejectedValueOnce(new ApiError(404, 'Tenant no encontrado'));
    signIn();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(async () => {
      await expect(result.current.deleteAccount()).rejects.toMatchObject({ status: 404 });
    });
    expect(sessionStore.get()).not.toBeNull();
  });

  test('a 409 (order in progress) keeps the session and is rethrown', async () => {
    vi.mocked(deleteMe).mockRejectedValueOnce(new ApiError(409, 'pedido en curso'));
    signIn();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(async () => {
      await expect(result.current.deleteAccount()).rejects.toMatchObject({ status: 409 });
    });
    expect(sessionStore.get()).not.toBeNull();
  });
});

describe('guest checkout (TASK-047)', () => {
  test('sends a normalised email and keeps the guest session like a sign-in', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() =>
      result.current.continueAsGuest({ firstName: 'Leo', email: '  Leo@Example.TEST ' }),
    );
    expect(guestCheckout).toHaveBeenCalledWith({ firstName: 'Leo', email: 'leo@example.test' });
    expect(sessionStore.get()).toMatchObject({ accessToken: 'ga', customer: { isGuest: true } });
    expect(result.current.isAuthenticated).toBe(true);
    expect(push.afterSignIn).toHaveBeenCalled();
  });
});
