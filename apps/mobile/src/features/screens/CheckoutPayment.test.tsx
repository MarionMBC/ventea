import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { sessionStore } from '../../api/session';
import type * as PaymentModule from '../../native/payment';
import { useEffect } from 'react';
import type { Product } from '../../types/product';
import { ToastProvider } from '../../components/feedback/ToastProvider';
import { AppStateProvider } from '../AppStateProvider';
import { useAppState } from '../appStateContext';
import { AuthProvider } from '../auth/AuthProvider';
import { resetMenuCache } from '../menu/useMenu';
import { checkoutAttempts } from '../orders/idempotency';
import { CheckoutScreen } from './CheckoutScreen';

/*
 * TASK-039: checkout with online payment (Square), against a mocked API. The
 * payment controller is the real one in native mode, with fake Capacitor
 * plugins: the test sees the link opened in the browser and fires the
 * browser's "closed" event itself.
 */

const browser = vi.hoisted(() => {
  const state: { finished?: () => void; native: boolean } = { native: true };
  return {
    state,
    open: vi.fn(async (_options: { url: string }) => undefined),
    close: vi.fn(async () => undefined),
    addListener: vi.fn(async (_event: 'browserFinished', listener: () => void) => {
      state.finished = listener;
      return { remove: async () => undefined };
    }),
  };
});

vi.mock('../../native/payment', async (importOriginal) => {
  const actual = await importOriginal<typeof PaymentModule>();
  const { refreshOrderPayment } = await import('../../api/endpoints');
  return {
    ...actual,
    payments: actual.createPaymentController({
      get native() {
        return browser.state.native;
      },
      scheme: 'app.ventea.template',
      browser,
      app: { addListener: async () => ({ remove: async () => undefined }) },
      refresh: refreshOrderPayment,
    }),
  };
});

const ITEM = 'item-1';
const ORDER_ID = '0b6f4b0e-6a43-4c55-9d1f-3f1c2a9e7d10';
const CHECKOUT_URL = 'https://square.link/u/abc';
/** "Pay" and the estimated total, in the build brand's currency. */
const PAY = 'Continue to payment';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const order = (status: string, extra: Record<string, unknown> = {}) => ({
  id: ORDER_ID,
  code: 'CH-0001',
  status,
  placedAt: new Date().toISOString(),
  ...extra,
});

const mockApi = ({
  onlinePayment,
  created,
  createStatus = 201,
  refreshed = order('confirmed', { paymentStatus: 'paid' }),
  pointsEnabled = false,
}: {
  onlinePayment: 'square' | null;
  pointsEnabled?: boolean;
  created: unknown;
  createStatus?: number;
  refreshed?: unknown;
}) => {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${new URL(url, 'http://localhost').pathname}`);
      if (url.endsWith('/api/locations')) {
        return json(200, [
          {
            id: 'l-1',
            name: 'Main Street',
            address: '1 Main St',
            latitude: 0,
            longitude: 0,
            phone: null,
            openingHours: null,
          },
        ]);
      }
      if (url.endsWith('/api/tenant')) {
        return json(200, {
          slug: 'demo-burgers',
          name: 'Demo Burgers',
          currency: 'USD',
          branding: {
            primaryColor: '#000',
            secondaryColor: '#fff',
            logoUrl: null,
            appDisplayName: null,
          },
          rewardProgram: {
            isEnabled: pointsEnabled,
            pointsPerCurrencyUnit: 1,
            redemptionValueCents: 1,
            minPointsToRedeem: 100,
            signupBonusPoints: 0,
          },
          onlinePayment,
        });
      }
      if (url.endsWith('/api/rewards/balance'))
        return json(200, { customerId: 'c-1', balance: 0, lifetimeEarned: 0 });
      if (url.endsWith('/api/menu')) {
        return json(200, {
          locationId: 'l-1',
          currency: 'USD',
          categories: [
            {
              id: 'cat-1',
              name: 'Chicken',
              sortOrder: 0,
              items: [
                {
                  id: ITEM,
                  categoryId: 'cat-1',
                  name: 'Hot chicken sandwich',
                  description: null,
                  imageUrl: null,
                  basePriceCents: 1290,
                  compareAtPriceCents: null,
                  tags: [],
                  isAvailable: true,
                  sortOrder: 0,
                  modifierGroups: [],
                },
              ],
            },
          ],
        });
      }
      if (url.endsWith('/api/orders') && method === 'POST') return json(createStatus, created);
      if (url.endsWith(`/api/orders/${ORDER_ID}/payment/refresh`) && method === 'POST') {
        return json(200, refreshed);
      }
      return json(404, { message: 'Not found' });
    }),
  );
  return { calls };
};

const sandwich: Product = {
  id: ITEM,
  name: 'Hot chicken sandwich',
  shortDescription: '',
  description: '',
  categoryId: 'cat-1',
  price: 12.9,
  tags: [],
  optionGroups: [],
};

/** Two sandwiches in the cart, as the guest left it. */
const SeedCart = () => {
  const { addLine, lines } = useAppState();
  useEffect(() => {
    if (lines.length === 0) addLine(sandwich, { quantity: 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);
  return null;
};

/** The message of the app's toast (IonToast takes it as a property, not as text). */
const toast = () =>
  (document.querySelector('ion-toast') as (HTMLElement & { message?: string }) | null)?.message;

const renderCheckout = () => {
  const onPlaceOrder = vi.fn();
  render(
    <AuthProvider>
      <AppStateProvider>
        <SeedCart />
        <ToastProvider>
          <CheckoutScreen onPlaceOrder={onPlaceOrder} />
        </ToastProvider>
      </AppStateProvider>
    </AuthProvider>,
  );
  return { onPlaceOrder };
};

beforeEach(() => {
  resetMenuCache();
  browser.open.mockClear();
  browser.state.finished = undefined;
  browser.state.native = true;
  checkoutAttempts.forget();
  sessionStore.set({
    accessToken: 'access',
    refreshToken: 'refresh',
    customer: {
      id: 'c-1',
      email: 'jordan@example.com',
      firstName: 'Jordan',
      lastName: 'Reyes',
      phone: null,
    },
  });
});

afterEach(() => {
  checkoutAttempts.forget();
  act(() => sessionStore.clear('signed-out'));
  vi.unstubAllGlobals();
});

describe('checkout with online payment (TASK-039)', () => {
  test('"Continue to payment" opens the payment link and checks the payment when the guest is back', async () => {
    const { calls } = mockApi({
      onlinePayment: 'square',
      created: order('pending_payment', {
        paymentStatus: 'pending',
        payment: {
          provider: 'square',
          checkoutUrl: CHECKOUT_URL,
          expiresAt: '2030-01-01T00:00:00Z',
        },
      }),
    });
    const { onPlaceOrder } = renderCheckout();

    expect(await screen.findByText('Pay online with Square')).toBeInTheDocument();
    /* TASK-047: the wallets Square's page offers, next to the pay button. */
    expect(screen.getByText('Apple Pay, Google Pay or card')).toBeInTheDocument();
    /* TASK-057: Square adds the catalog taxes on its page; the guest knows beforehand. */
    expect(
      screen.getByText('Taxes are added on the payment page, before you pay.'),
    ).toBeInTheDocument();
    /* TASK-049: with Square the guest is never offered paying at the counter. */
    expect(screen.queryByText('Pay at pickup')).toBeNull();
    const pay = await screen.findByRole('button', { name: PAY });
    fireEvent.click(pay);

    await waitFor(() => expect(browser.open).toHaveBeenCalledWith({ url: CHECKOUT_URL }));
    /* Behind the browser: "finishing your payment", never "your cart is empty". */
    expect(screen.getByText('Finishing your payment')).toBeInTheDocument();
    expect(screen.queryByText('Your cart is empty')).toBeNull();
    /* Still in the browser: nothing checked, no navigation yet. */
    expect(calls).not.toContain(`POST /api/orders/${ORDER_ID}/payment/refresh`);
    expect(onPlaceOrder).not.toHaveBeenCalled();

    act(() => browser.state.finished?.());

    await waitFor(() => expect(onPlaceOrder).toHaveBeenCalledWith(ORDER_ID));
    expect(calls).toContain(`POST /api/orders/${ORDER_ID}/payment/refresh`);
    await waitFor(() => expect(toast()).toBe('Payment received. Order CH-0001 confirmed'));
  });

  test('back without paying: tracking opens and says the payment is not there yet', async () => {
    mockApi({
      onlinePayment: 'square',
      created: order('pending_payment', {
        payment: {
          provider: 'square',
          checkoutUrl: CHECKOUT_URL,
          expiresAt: '2030-01-01T00:00:00Z',
        },
      }),
      refreshed: order('pending_payment'),
    });
    const { onPlaceOrder } = renderCheckout();
    fireEvent.click(await screen.findByRole('button', { name: PAY }));
    await waitFor(() => expect(browser.open).toHaveBeenCalled());
    act(() => browser.state.finished?.());

    await waitFor(() => expect(onPlaceOrder).toHaveBeenCalledWith(ORDER_ID));
    await waitFor(() =>
      expect(toast()).toBe('We have not received the payment for order CH-0001 yet'),
    );
  });

  test('web preview: no popup after the await; tracking opens and its Pay now opens the page', async () => {
    browser.state.native = false;
    const { calls } = mockApi({
      onlinePayment: 'square',
      created: order('pending_payment', {
        payment: {
          provider: 'square',
          checkoutUrl: CHECKOUT_URL,
          expiresAt: '2030-01-01T00:00:00Z',
        },
      }),
    });
    const { onPlaceOrder } = renderCheckout();
    fireEvent.click(await screen.findByRole('button', { name: PAY }));

    await waitFor(() => expect(onPlaceOrder).toHaveBeenCalledWith(ORDER_ID));
    expect(browser.open).not.toHaveBeenCalled();
    expect(calls.some((call) => call.includes('/payment/refresh'))).toBe(false);
    await waitFor(() => expect(toast()).toBe('Order CH-0001 is waiting for your payment'));
  });

  test('without onlinePayment the checkout is unchanged: "Place order", no browser', async () => {
    const { calls } = mockApi({ onlinePayment: null, created: order('confirmed') });
    const { onPlaceOrder } = renderCheckout();

    expect(await screen.findByText('Pay at pickup')).toBeInTheDocument();
    expect(screen.queryByText('Pay online with Square')).toBeNull();
    expect(screen.queryByText('Taxes are added on the payment page, before you pay.')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Place order/ }));

    await waitFor(() => expect(onPlaceOrder).toHaveBeenCalledWith(ORDER_ID));
    expect(browser.open).not.toHaveBeenCalled();
    expect(calls.some((call) => call.includes('/payment/refresh'))).toBe(false);
    await waitFor(() => expect(toast()).toBe('Order CH-0001 confirmed'));
  });

  test('payment provider down (502): the attempt stays and Retry is offered', async () => {
    mockApi({
      onlinePayment: 'square',
      createStatus: 502,
      created: {
        statusCode: 502,
        message: 'Square no responde',
        error: 'Bad Gateway',
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
      },
    });
    renderCheckout();
    fireEvent.click(await screen.findByRole('button', { name: PAY }));

    expect(
      await screen.findByText(
        'The payment service is not answering. Retry in a moment — it won’t be charged twice.',
      ),
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Retry/ })).toBeInTheDocument();
    expect(checkoutAttempts.pending('c-1')).not.toBeNull();
    expect(browser.open).not.toHaveBeenCalled();
  });
});

describe('checkout of a guest (TASK-047)', () => {
  const signInAs = (isGuest: boolean) =>
    act(() =>
      sessionStore.set({
        accessToken: 'access',
        refreshToken: 'refresh',
        customer: {
          id: 'g-1',
          email: 'leo@example.com',
          firstName: 'Leo',
          lastName: null,
          phone: null,
          isGuest,
        },
      }),
    );

  test('a guest gets no points section and no balance read, even with a points programme', async () => {
    signInAs(true);
    const { calls } = mockApi({ onlinePayment: 'square', created: null, pointsEnabled: true });
    renderCheckout();

    expect(await screen.findByRole('button', { name: PAY })).toBeInTheDocument();
    expect(screen.getByText('Apple Pay, Google Pay or card')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Points' })).toBeNull();
    expect(calls).not.toContain('GET /api/rewards/balance');
  });

  test('an account with the same programme does see its points', async () => {
    signInAs(false);
    const { calls } = mockApi({ onlinePayment: 'square', created: null, pointsEnabled: true });
    renderCheckout();

    expect(await screen.findByRole('heading', { name: 'Points' })).toBeInTheDocument();
    expect(calls).toContain('GET /api/rewards/balance');
  });
});
