import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../../api/client';
import { setLanguage } from '../../i18n';
import type { AuthValue } from './authContext';
import { AuthContext } from './authContext';
import { GuestScreen } from './GuestScreen';
import { LoginScreen } from './LoginScreen';

/* TASK-047: guest checkout. The API answers in Spanish; the screen speaks the app's language. */
const apiError = (status: number, message: string) => new ApiError(status, message, [message]);

const renderWith = (auth: Partial<AuthValue>, element: React.ReactElement) => {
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
  render(<AuthContext.Provider value={value}>{element}</AuthContext.Provider>);
};

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });

afterEach(() => setLanguage('en'));

describe('LoginScreen — guest checkout entry', () => {
  test('shows «Continue as guest» only when the page offers it', () => {
    const onContinueAsGuest = vi.fn();
    renderWith({}, <LoginScreen onContinueAsGuest={onContinueAsGuest} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));
    expect(onContinueAsGuest).toHaveBeenCalledTimes(1);
  });

  test('without the callback there is no guest button', () => {
    renderWith({}, <LoginScreen />);
    expect(screen.queryByRole('button', { name: 'Continue as guest' })).toBeNull();
  });
});

describe('GuestScreen', () => {
  test('checks name and email before calling the API', () => {
    const continueAsGuest = vi.fn();
    renderWith({ continueAsGuest }, <GuestScreen />);

    fill('Email', 'not-an-email');
    fill('Phone', '12');
    fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));

    expect(screen.getByText('Enter your first name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email.')).toBeInTheDocument();
    expect(screen.getByText('Enter a full phone number.')).toBeInTheDocument();
    expect(continueAsGuest).not.toHaveBeenCalled();
  });

  test('sends the trimmed form, leaves out empty optional fields and goes on', async () => {
    const continueAsGuest = vi.fn(() => Promise.resolve());
    const onSignedIn = vi.fn();
    renderWith({ continueAsGuest }, <GuestScreen onSignedIn={onSignedIn} />);

    fill('First name', '  Leo ');
    fill('Email', 'leo@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(continueAsGuest).toHaveBeenCalledWith({
      firstName: 'Leo',
      lastName: undefined,
      email: 'leo@example.test',
      phone: undefined,
    });
  });

  test('an email with an account (409) says so in English, with a way to sign in', async () => {
    const continueAsGuest = vi.fn(() =>
      Promise.reject(apiError(409, 'Ya existe una cuenta con ese email')),
    );
    const onOpenLogin = vi.fn();
    renderWith({ continueAsGuest }, <GuestScreen onOpenLogin={onOpenLogin} />);

    fill('First name', 'Leo');
    fill('Email', 'ana@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));

    expect(
      await screen.findByText('There is already an account with this email. Sign in instead.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Could not continue as a guest')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Already have an account? Sign in' }));
    expect(onOpenLogin).toHaveBeenCalledTimes(1);
  });

  test('in Spanish it keeps the API’s sentence', async () => {
    setLanguage('es');
    const continueAsGuest = vi.fn(() =>
      Promise.reject(apiError(409, 'Ya existe una cuenta con ese email')),
    );
    renderWith({ continueAsGuest }, <GuestScreen />);

    fill('Nombre', 'Leo');
    fill('Correo', 'ana@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Continuar como invitado' }));

    expect(await screen.findByText('Ya existe una cuenta con ese email')).toBeInTheDocument();
  });
});
