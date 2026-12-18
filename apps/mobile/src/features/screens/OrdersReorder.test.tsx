import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { sessionStore } from '../../api/session';
import { setLanguage } from '../../i18n';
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
        {
          id: 'item-2',
          categoryId: 'c-1',
          name: 'Fries',
          description: null,
          imageUrl: null,
          basePriceCents: 400,
          compareAtPriceCents: null,
          tags: [],
          isAvailable: true,
          sortOrder: 1,
          modifierGroups: [],
        },
      ],
    },
  ],
};

const apiLine = (id: string, menuItemId: string, quantity: number) => ({
  id,
  menuItemId,
  nameSnapshot: 'Hot chicken sandwich',
  quantity,
  unitPriceCents: 1290,
  totalCents: 1290 * quantity,
  selectedOptions: [],
  notes: null,
});

const apiOrder = (
  id: string,
  code: string,
  menuItemId: string,
  status = 'completed',
  quantity = 2,
) => ({
  id,
  code,
  status,
  paymentStatus: 'paid',
  fulfillmentType: 'pickup',
  locationId: 'l-1',
  lines: [apiLine(`${id}-ln`, menuItemId, quantity)],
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

const mockApi = (orders: unknown[], menuStatus = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/orders') return json(200, orders);
      const one = orders.find((order) => path === `/api/orders/${(order as { id: string }).id}`);
      if (one) return json(200, one);
      if (path === '/api/menu') {
        return menuStatus === 200
          ? json(200, menu)
          : json(menuStatus, { message: 'Error interno' });
      }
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
  setLanguage('en');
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
      expect.objectContaining({
        message: 'Added 2 items to your cart.',
        tone: 'success',
        position: 'top',
      }),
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

  test('the menu failing to load: error toast, nothing added, no navigation', async () => {
    mockApi([available], 500);
    const onOpenCart = vi.fn();
    const { showToast } = renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    fireEvent.click(await screen.findByRole('button', { name: 'Reorder' }));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'We could not load the menu. Try again.',
          tone: 'danger',
        }),
      ),
    );
    expect(onOpenCart).not.toHaveBeenCalled();
    expect(screen.getByTestId('cart')).toHaveTextContent(/^0:$/);
  });

  test('a line that left the menu: the rest is added and the toast warns in the same units', async () => {
    const mixed = {
      ...available,
      lines: [apiLine('ln-a', 'item-1', 2), apiLine('ln-b', 'item-gone', 3)],
    };
    mockApi([mixed]);
    const onOpenCart = vi.fn();
    const { showToast } = renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    fireEvent.click(await screen.findByRole('button', { name: 'Reorder' }));

    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('cart')).toHaveTextContent(/^2:Hot chicken sandwich/);
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Added 2 items to your cart. 3 items from that order are no longer available.',
        tone: 'warning',
        position: 'top',
      }),
    );
  });

  test('on top of a cart that already has things: it adds, it does not replace', async () => {
    const fries = { ...apiOrder('o-3', 'CH-0003', 'item-2', 'completed', 1) };
    mockApi([available, fries]);
    const onOpenCart = vi.fn();
    renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    const cardOf = async (code: string) =>
      (await screen.findByText(`Order #${code}`)).closest('article') as HTMLElement;
    fireEvent.click(within(await cardOf('CH-0003')).getByRole('button', { name: 'Reorder' }));
    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    fireEvent.click(within(await cardOf('CH-0001')).getByRole('button', { name: 'Reorder' }));
    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(2));

    const cart = screen.getByTestId('cart');
    expect(cart).toHaveTextContent(/^3:/);
    expect(cart).toHaveTextContent('Fries');
    expect(cart).toHaveTextContent('Hot chicken sandwich');
  });

  test('a line capped at 99: the toast counts what really entered', async () => {
    const big = apiOrder('o-4', 'CH-0004', 'item-1', 'completed', 98);
    mockApi([big, available]);
    const onOpenCart = vi.fn();
    const { showToast } = renderWith(<OrdersScreen onOpenCart={onOpenCart} />);
    await openHistory();

    const cardOf = async (code: string) =>
      (await screen.findByText(`Order #${code}`)).closest('article') as HTMLElement;
    fireEvent.click(within(await cardOf('CH-0004')).getByRole('button', { name: 'Reorder' }));
    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    fireEvent.click(within(await cardOf('CH-0001')).getByRole('button', { name: 'Reorder' }));
    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(2));

    expect(screen.getByTestId('cart')).toHaveTextContent(/^99:/);
    expect(showToast).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'Added 1 item to your cart.', tone: 'success' }),
    );
  });

  test('leaving the screen while the menu loads: lines are added, no navigation', async () => {
    mockApi([available]);
    const onOpenCart = vi.fn();
    const showToast = vi.fn();
    const view = render(
      <AuthProvider>
        <AppStateProvider>
          <ToastContext.Provider value={{ showToast }}>
            <OrdersScreen onOpenCart={onOpenCart} />
          </ToastContext.Provider>
        </AppStateProvider>
      </AuthProvider>,
    );
    await openHistory();
    fireEvent.click(await screen.findByRole('button', { name: 'Reorder' }));
    view.unmount();

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(onOpenCart).not.toHaveBeenCalled();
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

  test('in Spanish the toast and the button speak Spanish', async () => {
    setLanguage('es');
    mockApi([available]);
    const onOpenCart = vi.fn();
    const { showToast } = renderWith(<OrderTrackingScreen orderId="o-1" onOpenCart={onOpenCart} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pedir de nuevo' }));

    await waitFor(() => expect(onOpenCart).toHaveBeenCalledTimes(1));
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Agregamos 2 productos a tu carrito.' }),
    );
  });

  test('a confirmed order does not offer it either', async () => {
    mockApi([apiOrder('o-1', 'CH-0001', 'item-1', 'confirmed')]);
    renderWith(<OrderTrackingScreen orderId="o-1" />);
    expect(await screen.findByText(/CH-0001/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Order again' })).toBeNull();
  });

  test('an order still in progress does not offer it', async () => {
    mockApi([apiOrder('o-1', 'CH-0001', 'item-1', 'preparing')]);
    renderWith(<OrderTrackingScreen orderId="o-1" />);
    expect(await screen.findAllByText('In the kitchen')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Order again' })).toBeNull();
  });
});
