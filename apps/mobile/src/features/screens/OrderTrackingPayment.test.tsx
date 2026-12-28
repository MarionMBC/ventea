import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { sessionStore } from '../../api/session';
import type * as PaymentModule from '../../native/payment';
import { ToastProvider } from '../../components/feedback/ToastProvider';
import { AuthProvider } from '../auth/AuthProvider';
import { AppStateProvider } from '../AppStateProvider';
import { resetMenuCache } from '../menu/useMenu';
import { OrderTrackingScreen } from './OrderTrackingScreen';

/*
 * TASK-039: an order waiting for its online payment, in tracking. "Pay now"
 * reopens the checkout link; "Cancel order" is there whatever the brand's
 * cancellation policy (the API lets the guest cancel an unpaid order).
 */

const browser = vi.hoisted(() => {
  const state: { finished?: () => void } = {};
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
      native: true,
      scheme: 'app.ventea.template',
      browser,
      app: { addListener: async () => ({ remove: async () => undefined }) },
      refresh: refreshOrderPayment,
    }),
  };
});

const ORDER_ID = '0b6f4b0e-6a43-4c55-9d1f-3f1c2a9e7d10';
const CHECKOUT_URL = 'https://square.link/u/abc';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const apiOrder = (status: string, extra: Record<string, unknown> = {}) => ({
  id: ORDER_ID,
  code: 'CH-0007',
  status,
  paymentStatus: status === 'pending_payment' ? 'pending' : 'paid',
  fulfillmentType: 'pickup',
  locationId: 'l-1',
  lines: [
    {
      id: 'ln-1',
      menuItemId: 'item-1',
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
  placedAt: new Date().toISOString(),
  scheduledFor: null,
  ...extra,
});

const unpaid = apiOrder('pending_payment', {
  payment: { provider: 'square', checkoutUrl: CHECKOUT_URL, expiresAt: '2030-01-01T15:30:00Z' },
});

const mockApi = (state: { current: unknown }) => {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${new URL(url, 'http://localhost').pathname}`);
      if (url.endsWith(`/api/orders/${ORDER_ID}`) && method === 'GET')
        return json(200, state.current);
      if (url.endsWith(`/api/orders/${ORDER_ID}/payment/refresh`)) {
        state.current = apiOrder('confirmed');
        return json(200, state.current);
      }
      if (url.endsWith(`/api/orders/${ORDER_ID}/cancel`)) {
        state.current = apiOrder('cancelled');
        return json(200, state.current);
      }
      /* Tenant without a cancellation policy: only the unpaid order can be cancelled. */
      if (url.endsWith('/api/tenant')) return json(500, { message: 'Error interno' });
      if (url.endsWith('/api/menu'))
        return json(200, { locationId: 'l-1', currency: 'USD', categories: [] });
      return json(404, { message: 'Not found' });
    }),
  );
  return { calls };
};

const renderTracking = () =>
  render(
    <AuthProvider>
      <AppStateProvider>
        <ToastProvider>
          <OrderTrackingScreen orderId={ORDER_ID} />
        </ToastProvider>
      </AppStateProvider>
    </AuthProvider>,
  );

beforeEach(() => {
  resetMenuCache();
  browser.open.mockClear();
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

describe('tracking an order waiting for its payment (TASK-039)', () => {
  test('"Waiting for payment" with Pay now and Cancel order; Pay now reopens the link', async () => {
    const state = { current: unpaid as unknown };
    const { calls } = mockApi(state);
    renderTracking();

    expect(await screen.findAllByText('Waiting for payment')).not.toHaveLength(0);
    expect(screen.getByText('Complete your payment')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pay now' }));
    await waitFor(() => expect(browser.open).toHaveBeenCalledWith({ url: CHECKOUT_URL }));
    act(() => browser.state.finished?.());

    await waitFor(() => expect(calls).toContain(`POST /api/orders/${ORDER_ID}/payment/refresh`));
    /* Paid: the kitchen timeline replaces the payment state, the buttons go. */
    expect(await screen.findAllByText('Received')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Pay now' })).toBeNull();
    expect(screen.queryByText('Complete your payment')).toBeNull();
  });

  test('no link (the API retired it, TASK-038): no Pay now, Cancel order still there', async () => {
    mockApi({
      current: apiOrder('pending_payment', {
        payment: { provider: 'square', checkoutUrl: null, expiresAt: null },
      }),
    });
    renderTracking();
    expect(await screen.findByRole('button', { name: 'Cancel order' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay now' })).toBeNull();
    expect(screen.getByText('We’re confirming your payment…')).toBeInTheDocument();
    expect(screen.queryByText('Complete your payment')).toBeNull();
    expect(browser.open).not.toHaveBeenCalled();
  });

  test('the tax Square added is itemised above the total (TASK-057)', async () => {
    mockApi({
      current: apiOrder('confirmed', { subtotalCents: 2600, taxCents: 300, totalCents: 2900 }),
    });
    renderTracking();
    const tax = await screen.findByText('Tax');
    expect(tax.parentElement).toHaveTextContent('$3');
    expect(screen.getByText('Subtotal').parentElement).toHaveTextContent('$26');
    expect(screen.getByText('Total').parentElement).toHaveTextContent('$29');
  });

  test('a paid order shows no payment actions', async () => {
    mockApi({ current: apiOrder('confirmed') });
    renderTracking();
    expect(await screen.findAllByText('Received')).not.toHaveLength(0);
    expect(screen.queryByText('Waiting for payment')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pay now' })).toBeNull();
  });
});
