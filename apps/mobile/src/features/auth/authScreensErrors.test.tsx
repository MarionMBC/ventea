import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApiError } from '../../api/client';
import { setLanguage } from '../../i18n';
import type { AuthValue } from './authContext';
import { AuthContext } from './authContext';
import { LoginScreen } from './LoginScreen';
import { RegisterScreen } from './RegisterScreen';

/* The API answers in Spanish; the screens must speak the app's language. */
const apiError = (status: number, message: string) => new ApiError(status, message, [message]);

const renderWith = (auth: Partial<AuthValue>, screenElement: React.ReactElement) => {
  const value: AuthValue = {
    customer: null,
    isAuthenticated: false,
    signIn: vi.fn(),
    signUp: vi.fn(),
    continueAsGuest: vi.fn(),
    signInWithProvider: vi.fn(),
    signOut: vi.fn(),
    deleteAccount: vi.fn(),
    updateCustomer: vi.fn(),
    ...auth,
  };
  render(<AuthContext.Provider value={value}>{screenElement}</AuthContext.Provider>);
};

const signInWith = () => {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-pass' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
};

afterEach(() => setLanguage('en'));

describe('LoginScreen — a refused sign-in', () => {
  test('in English it says so in English (401 from the API)', async () => {
    const signIn = vi.fn(() => Promise.reject(apiError(401, 'Email o contraseña incorrectos')));
    renderWith({ signIn }, <LoginScreen />);

    signInWith();

    expect(await screen.findByText('Wrong email or password.')).toBeInTheDocument();
    expect(screen.getByText('Could not sign in')).toBeInTheDocument();
    expect(screen.queryByText(/contraseña/i)).not.toBeInTheDocument();
  });

  test('in Spanish it keeps the API’s sentence', async () => {
    setLanguage('es');
    const signIn = vi.fn(() => Promise.reject(apiError(401, 'Email o contraseña incorrectos')));
    renderWith({ signIn }, <LoginScreen />);

    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'mala' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(await screen.findByText('Email o contraseña incorrectos')).toBeInTheDocument();
  });

  test('an unknown API sentence in English becomes a generic one by status', async () => {
    const signIn = vi.fn(() => Promise.reject(apiError(429, 'Demasiados intentos, espera')));
    renderWith({ signIn }, <LoginScreen />);

    signInWith();

    expect(
      await screen.findByText('Too many attempts. Wait a moment and try again.'),
    ).toBeInTheDocument();
  });
});

describe('RegisterScreen — an email already registered', () => {
  test('in English it says so in English (409 from the API)', async () => {
    const signUp = vi.fn(() => Promise.reject(apiError(409, 'Ya existe una cuenta con ese email')));
    renderWith({ signUp }, <RegisterScreen />);

    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Reyes' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long-enough-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(
      await screen.findByText('There is already an account with this email. Sign in instead.'),
    ).toBeInTheDocument();
    expect(signUp).toHaveBeenCalledTimes(1);
  });
});
