import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { deleteMe, guestCheckout, login, register, socialSignIn } from '../../api/endpoints';
import { sessionStore } from '../../api/session';
import type {
  Customer,
  GuestCheckoutInput,
  LoginInput,
  RegisterInput,
  SocialProvider,
} from '../../api/types';
import { push } from '../../native/push';
import { obtainIdToken } from '../../native/socialLogin';
import { AuthContext } from './authContext';
import type { AuthValue } from './authContext';

/**
 * Session state for the React tree. The session itself lives in
 * `api/session` so the HTTP client can refresh or clear it without React;
 * this provider only mirrors it. When a refresh fails the client clears the
 * store, the subscription below flips the app to signed out, and the guarded
 * pages redirect to the login on their next render.
 */
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [customer, setCustomer] = useState<Customer | null>(
    () => sessionStore.get()?.customer ?? null,
  );

  useEffect(() => sessionStore.subscribe((session) => setCustomer(session?.customer ?? null)), []);

  const signIn = useCallback(async (input: LoginInput) => {
    const {
      accessToken,
      refreshToken,
      customer: signedIn,
    } = await login({
      ...input,
      email: input.email.trim().toLowerCase(),
    });
    sessionStore.set({ accessToken, refreshToken, customer: signedIn });
    void push.afterSignIn();
  }, []);

  const signUp = useCallback(async (input: RegisterInput) => {
    const {
      accessToken,
      refreshToken,
      customer: created,
    } = await register({
      ...input,
      email: input.email.trim().toLowerCase(),
    });
    sessionStore.set({ accessToken, refreshToken, customer: created });
    void push.afterSignIn();
  }, []);

  const continueAsGuest = useCallback(async (input: GuestCheckoutInput) => {
    const {
      accessToken,
      refreshToken,
      customer: guest,
    } = await guestCheckout({
      ...input,
      email: input.email.trim().toLowerCase(),
    });
    sessionStore.set({ accessToken, refreshToken, customer: guest });
    void push.afterSignIn();
  }, []);

  const signInWithProvider = useCallback(async (provider: SocialProvider) => {
    const input = await obtainIdToken(provider);
    const { accessToken, refreshToken, customer: signedIn } = await socialSignIn(provider, input);
    sessionStore.set({ accessToken, refreshToken, customer: signedIn });
    void push.afterSignIn();
  }, []);

  const signOut = useCallback(async () => {
    /* The device is forgotten on the API while the session still exists
       (a stale access token is refreshed as usual), within a few seconds at
       most; only then is the session cleared. */
    await push.beforeSignOut();
    sessionStore.clear('signed-out');
  }, []);
  const deleteAccount = useCallback(async () => {
    /* The API deletes the devices with the account: nothing to forget first.
       A retry after a lost answer gets 204 again (the API is idempotent), so
       any error here means the account may still exist: keep the session. */
    await deleteMe();
    await push.afterAccountDeleted();
    sessionStore.clear('signed-out');
  }, []);
  const updateCustomer = useCallback((next: Customer) => sessionStore.setCustomer(next), []);

  const value = useMemo<AuthValue>(
    () => ({
      customer,
      isAuthenticated: customer !== null,
      signIn,
      signUp,
      continueAsGuest,
      signInWithProvider,
      signOut,
      deleteAccount,
      updateCustomer,
    }),
    [
      customer,
      signIn,
      signUp,
      continueAsGuest,
      signInWithProvider,
      signOut,
      deleteAccount,
      updateCustomer,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
