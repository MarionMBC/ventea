import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AuthValue } from '../auth/authContext';
import { AuthContext } from '../auth/authContext';
import { AppStateContext } from '../appStateContext';
import type { AppStateValue } from '../appStateContext';
import { CartScreen } from './CartScreen';

// The line card is not under test: a bare line is enough to leave the empty state.
vi.mock('../../components/cards/CartItemCard', () => ({ CartItemCard: () => null }));

/* TASK-047: the pickup note must not promise points to a guest or to nobody. */

const customer = {
  id: 'c-1',
  email: 'ana@example.test',
  firstName: 'Ana',
  lastName: null,
  phone: null,
};

const renderCart = (who: AuthValue['customer']) => {
  const auth: AuthValue = {
    customer: who,
    isAuthenticated: who !== null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    continueAsGuest: vi.fn(),
    signInWithProvider: vi.fn(),
    signOut: vi.fn(),
    deleteAccount: vi.fn(),
    updateCustomer: vi.fn(),
  };
  const state = {
    lines: [{ id: 'l-1' }],
    cartSubtotal: 1000,
    setQuantity: vi.fn(),
    removeLine: vi.fn(),
  } as unknown as AppStateValue;
  render(
    <AuthContext.Provider value={auth}>
      <AppStateContext.Provider value={state}>
        <CartScreen />
      </AppStateContext.Provider>
    </AuthContext.Provider>,
  );
};

describe('CartScreen pickup note', () => {
  test('an account is told points can be used at checkout', () => {
    renderCart(customer);
    expect(screen.getByText(/Points can be used at checkout/)).toBeInTheDocument();
  });

  test('nobody signed in gets the note without points', () => {
    renderCart(null);
    expect(screen.getByText('Orders are for pickup.')).toBeInTheDocument();
    expect(screen.queryByText(/Points/)).toBeNull();
  });

  test('a guest session gets the note without points', () => {
    renderCart({ ...customer, isGuest: true });
    expect(screen.getByText('Orders are for pickup.')).toBeInTheDocument();
    expect(screen.queryByText(/Points/)).toBeNull();
  });
});
