import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../../api/client';
import type * as Endpoints from '../../api/endpoints';
import type * as Runtime from '../../brand/runtime';
import { setLanguage } from '../../i18n';
import type * as Social from '../../native/socialLogin';
import { SocialSignInCancelled } from '../../native/socialLogin';
import type { AuthValue } from './authContext';
import { AuthContext } from './authContext';
import { LoginScreen } from './LoginScreen';
import { RegisterScreen } from './RegisterScreen';

/** TASK-050: the Google / Apple buttons on the sign-in and sign-up screens. */
const state = vi.hoisted(() => ({
  platform: 'ios' as 'ios' | 'android' | 'web',
  socialLogin: { google: true, apple: true } as { google: boolean; apple: boolean } | undefined,
}));

vi.mock('../../brand/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof Runtime>();
  return {
    ...actual,
    IS_BUILD_BRAND: true,
    BUILD_BRAND: {
      ...actual.BUILD_BRAND,
      socialLogin: {
        google: {
          webClientId: '123-web.apps.googleusercontent.com',
          iosClientId: '123-ios.apps.googleusercontent.com',
        },
        apple: { enabled: true },
      },
    },
  };
});

vi.mock('../../native/socialLogin', async (importOriginal) => ({
  ...(await importOriginal<typeof Social>()),
  currentPlatform: () => state.platform,
}));

vi.mock('../../api/endpoints', async (importOriginal) => ({
  ...(await importOriginal<typeof Endpoints>()),
  getTenant: vi.fn(async () => ({ socialLogin: state.socialLogin })),
}));

const renderWith = (auth: Partial<AuthValue>, element: React.ReactElement) => {
  const value: AuthValue = {
    customer: null,
    isAuthenticated: false,
    signIn: vi.fn(),
    signUp: vi.fn(),
    continueAsGuest: vi.fn(),
    signInWithProvider: vi.fn(async () => undefined),
    signOut: vi.fn(),
    deleteAccount: vi.fn(),
    updateCustomer: vi.fn(),
    ...auth,
  };
  render(<AuthContext.Provider value={value}>{element}</AuthContext.Provider>);
  return value;
};

afterEach(() => {
  state.platform = 'ios';
  state.socialLogin = { google: true, apple: true };
  setLanguage('en');
});

describe('SocialSignIn (TASK-050)', () => {
  test('iOS sign-in: Apple and Google; tapping one signs in and moves on', async () => {
    const onSignedIn = vi.fn();
    const auth = renderWith({}, <LoginScreen onSignedIn={onSignedIn} />);
    const apple = await screen.findByRole('button', { name: 'Sign in with Apple' });
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();

    fireEvent.click(apple);
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(auth.signInWithProvider).toHaveBeenCalledWith('apple');
  });

  test('Android sign-up: Google only', async () => {
    state.platform = 'android';
    renderWith({}, <RegisterScreen />);
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in with Apple' })).not.toBeInTheDocument();
  });

  test('no buttons when the API has it off, nor on the web', async () => {
    state.socialLogin = undefined;
    renderWith({}, <LoginScreen />);
    await screen.findByRole('button', { name: 'Sign in' });
    await Promise.resolve();
    expect(screen.queryByRole('button', { name: /Google|Apple/ })).not.toBeInTheDocument();
  });

  test('closing the provider sheet shows nothing', async () => {
    const onSignedIn = vi.fn();
    const signInWithProvider = vi.fn(() => Promise.reject(new SocialSignInCancelled()));
    renderWith({ signInWithProvider }, <LoginScreen onSignedIn={onSignedIn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(signInWithProvider).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  test('an API refusal is shown in the app language', async () => {
    const message = 'El proveedor no confirmó tu email';
    const signInWithProvider = vi.fn(() => Promise.reject(new ApiError(400, message, [message])));
    renderWith({ signInWithProvider }, <RegisterScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your account did not share a confirmed email',
    );
  });

  test('an account that cannot be linked asks for the password', async () => {
    const message = 'Ya hay una cuenta con este email. Inicia sesión con tu contraseña.';
    const signInWithProvider = vi.fn(() => Promise.reject(new ApiError(409, message, [message])));
    renderWith({ signInWithProvider }, <LoginScreen onSignedIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'There is already an account with this email. Sign in with your password.',
    );
  });
});
