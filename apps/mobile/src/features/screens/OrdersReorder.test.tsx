import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { sessionStore } from '../../api/session';
import { ToastContext } from '../../components/feedback/toastContext';
import { AppStateProvider } from '../AppStateProvider';
import { useAppState } from '../appStateContext';
import { AuthProvider } from '../auth/AuthProvider';
import { resetMenuCache } from '../menu/useMenu';
import { OrderTrackingScreen } from './OrderTrackingScreen';
import { OrdersScreen } from './OrdersScreen';

/*
 * TASK-046: one-tap reorder from the order history and from a picked-up
 * order's detail. The lines land in the cart (menu prices of today) and the
 * guest is taken to the cart.
 */

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const menu = {
  locationId: 'l-1',
  currency: 'USD',
  categories: [
    {
      id: 'c-1',
      name: 'Sandwiches',
      sortOrder: 0,
      items: [
        {
          id: 'item-1',
          categoryId: 'c-1',
          name: 'Hot chicken sandwich',
          description: null,
          imageUrl: null,
          basePriceCents: 1350,
          compareAtPriceCents: null,
          tags: [],
          isAvailable: true,
          sortOrder: 0,
          modifierGroups: [],
        },
      ],
    },
  ],
};

const apiOrder = (id: string, code: string, menuItemId: string, status = 'completed') => ({
  id,
  code,
  status,
  paymentStatus: 'paid',
  fulfillmentType: 'pickup',
  locationId: 'l-1',
  lines: [
    {
      id: `${id}-ln`,
      menuItemId,
      nameSnapshot: 'Hot chicken sandwich',
      quantity: 2,
      unitPriceCents: 1290,
      totalCents: 2580,
      selectedOptions: [],
      notes: null,
    },
  ],
  subtotalCents: 2580,
  discountCents: 0,
  taxCents: 0,
  totalCents: 2580,
  pointsEarned: 0,
  pointsRedeemed: 0,
  placedAt: '2026-12-16T18:00:00Z',
  scheduledFor: null,
});

const available = apiOrder('o-1', 'CH-0001', 'item-1');
const retired = apiOrder('o-2', 'CH-0002', 'item-gone');

const mockApi = (orders: unknown[]) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/orders') return json(200, orders);
      const one = orders.find((order) => path === `/api/orders/${(order as { id: string }).id}`);
      if (one) return json(200, one);
      if (path === '/api/menu') return json(200, menu);
      if (path === '/api/tenant') return json(500, { message: 'Error interno' });
      return json(404, { message: 'Not found' });
    }),
  );

const CartProbe = () => {
  const { lines, cartCount } = useAppState();
  return (
    <output data-testid="cart">
      {cartCount}:{lines.map((line) => `${line.product.name}@${line.lineTotal}`).join(',')}
    </output>
  );
};

const renderWith = (children: ReactNode) => {
  const showToast = vi.fn();
  render(
    <AuthProvider>
      <AppStateProvider>
        <ToastContext.Provider value={{ showToast }}>
          {children}
          <CartProbe />
        </ToastContext.Provider>
      </AppStateProvider>
    </AuthProvider>,
  );
  return { showToast };
};

const openHistory = async () => {
  fireEvent.click(await screen.findByRole('tab', { name: 'History' }));
};

beforeEach(() => {
  resetMenuCache();
  window.localStorage.clear();
  sessionStore.set({
    accessToken: 'access',
    refreshToken: 'refresh',
    customer: { id: 'c-1', email: 'j@example.com', firstName: 'J', lastName: 'R', phone: null },
  });
});

afterEach(() => {
  act(() => sessionStore.clear('signed-out'));
  vi.unstubAllGlobals();
});

describe('reorder from the order history (TASK-046)', () => {
  test('Reorder adds the order at today’s prices and opens the cart', async () => {
    mockApi([available]);
    const onOpenCart = vi.fn();
    const { showToast } = renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    const card = (await screen.findByText('Order #CH-0001')).closest('article')!;
    fireEvent.click(within(card as HTMLElement).getByRole('button', { name: 'Reorder' }));

    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('cart')).toHaveTextContent('2:Hot chicken sandwich@27');
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Added 2 items to your cart.', tone: 'success' }),
    );
  });

  test('an order whose dish left the menu: error toast, nothing added, no navigation', async () => {
    mockApi([retired]);
    const onOpenCart = vi.fn();
    const { showToast } = renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    fireEvent.click(await screen.findByRole('button', { name: 'Reorder' }));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'The items from that order are no longer available.',
          tone: 'danger',
        }),
      ),
    );
    expect(onOpenCart).not.toHaveBeenCalled();
    expect(screen.getByTestId('cart')).toHaveTextContent(/^0:$/);
  });

  test('a double tap adds the order once', async () => {
    mockApi([available]);
    const onOpenCart = vi.fn();
    renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    const button = await screen.findByRole('button', { name: 'Reorder' });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('cart')).toHaveTextContent(/^2:/);
  });
});

describe('order again from the order detail (TASK-046)', () => {
  test('a picked-up order offers Order again, which fills the cart and opens it', async () => {
    mockApi([available]);
    const onOpenCart = vi.fn();
    renderWith(<OrderTrackingScreen orderId="o-1" onOpenCart={onOpenCart} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Order again' }));

    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('cart')).toHaveTextContent(/^2:Hot chicken sandwich/);
  });

  test('an order still in progress does not offer it', async () => {
    mockApi([apiOrder('o-1', 'CH-0001', 'item-1', 'preparing')]);
    renderWith(<OrderTrackingScreen orderId="o-1" />);
    expect(await screen.findAllByText('In the kitchen')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Order again' })).toBeNull();
  });
});
