import { describe, expect, test, vi } from 'vitest';
import type { URLOpenListenerEvent } from '@capacitor/app';
import type { ApiOrder } from '../api/types';
import { createPaymentController, isTrustedCheckoutUrl, orderIdFromAppUrl } from './payment';
import type { AppUrlPlugin, BrowserPlugin, PaymentDeps } from './payment';

const SCHEME = 'com.carolinahotchicken.app';
const ID = '0b6f4b0e-6a43-4c55-9d1f-3f1c2a9e7d10';
const URL = 'https://square.link/u/abc';

const order = (status: ApiOrder['status']) => ({ id: ID, code: 'CH-1', status }) as ApiOrder;

/** Fake Capacitor plugins: the test fires the browser and deep-link events by hand. */
const setup = (overrides: Partial<PaymentDeps> = {}) => {
  let finished: (() => void) | undefined;
  let urlOpen: ((event: URLOpenListenerEvent) => void) | undefined;
  const removeFinished = vi.fn(async () => undefined);
  const browser = {
    open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    addListener: vi.fn(async (_event: 'browserFinished', listener: () => void) => {
      finished = listener;
      return { remove: removeFinished };
    }),
  } satisfies BrowserPlugin;
  const app = {
    addListener: vi.fn(
      async (_event: 'appUrlOpen', listener: (event: URLOpenListenerEvent) => void) => {
        urlOpen = listener;
        return { remove: async () => undefined };
      },
    ),
  } satisfies AppUrlPlugin;
  const refresh = vi.fn(async () => order('confirmed'));
  const controller = createPaymentController({
    native: true,
    scheme: SCHEME,
    browser,
    app,
    refresh,
    ...overrides,
  });
  return {
    controller,
    browser,
    app,
    refresh,
    removeFinished,
    closeBrowser: () => finished?.(),
    openUrl: (url: string) => urlOpen?.({ url }),
  };
};

/** Lets the awaited plugin calls inside `pay` run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('orderIdFromAppUrl', () => {
  test.each([
    `${SCHEME}://orders/${ID}`,
    `${SCHEME}://orders/${ID}/`,
    `${SCHEME}:///orders/${ID}`,
    `${SCHEME}://orders/${ID}?status=paid`,
    `COM.CarolinaHotChicken.app://orders/${ID}`,
  ])('%s → the order id', (url) => {
    expect(orderIdFromAppUrl(url, SCHEME)).toBe(ID);
  });

  test.each([
    `other.app://orders/${ID}`,
    `https://carolinahotchicken.com/orders/${ID}`,
    `${SCHEME}://orders/not-an-id`,
    `${SCHEME}://orders/${ID}/cancel`,
    `${SCHEME}://profile`,
    `comXcarolinahotchicken.app://orders/${ID}`,
    `${SCHEME}://orders/%E0%A4%A`,
  ])('%s → null', (url) => {
    expect(orderIdFromAppUrl(url, SCHEME)).toBeNull();
  });
});

describe('pay', () => {
  test('opens the checkout, waits for the browser to close, then checks the payment', async () => {
    const { controller, browser, refresh, removeFinished, closeBrowser } = setup();
    const paid = controller.pay(ID, URL);
    await flush();
    expect(browser.open).toHaveBeenCalledWith({ url: URL });
    expect(refresh).not.toHaveBeenCalled();

    closeBrowser();
    await expect(paid).resolves.toMatchObject({ status: 'confirmed' });
    expect(refresh).toHaveBeenCalledWith(ID);
    expect(removeFinished).toHaveBeenCalled();
  });

  test('the return deep link ends the wait too, closes the browser and checks once', async () => {
    const { controller, browser, refresh, closeBrowser, openUrl } = setup();
    await controller.init(vi.fn());
    const paid = controller.pay(ID, URL);
    await flush();

    openUrl(`${SCHEME}://orders/${ID}`);
    closeBrowser();
    await expect(paid).resolves.toMatchObject({ status: 'confirmed' });
    expect(browser.close).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('a failed check answers undefined (tracking shows the last known state)', async () => {
    const { controller, closeBrowser } = setup({
      refresh: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    const paid = controller.pay(ID, URL);
    await flush();
    closeBrowser();
    await expect(paid).resolves.toBeUndefined();
  });

  test('a browser that cannot open still checks the payment, without hanging', async () => {
    const { controller, browser, refresh } = setup();
    browser.open.mockRejectedValueOnce(new Error('no browser'));
    await expect(controller.pay(ID, URL)).resolves.toMatchObject({ status: 'confirmed' });
    expect(refresh).toHaveBeenCalledWith(ID);
  });

  test('web preview: opens a tab and answers at once, with no check', async () => {
    const { controller, browser, refresh } = setup({ native: false });
    await expect(controller.pay(ID, URL)).resolves.toBeUndefined();
    expect(browser.open).toHaveBeenCalledWith({ url: URL });
    expect(browser.addListener).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test('subscribers hear every checked order', async () => {
    const { controller, closeBrowser } = setup();
    const heard = vi.fn();
    const unsubscribe = controller.subscribe(heard);
    const paid = controller.pay(ID, URL);
    await flush();
    closeBrowser();
    await paid;
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ id: ID, status: 'confirmed' }));
    unsubscribe();
  });
});

describe('deep link while a payment is open', () => {
  const OTHER = '7c1d2e3f-4a5b-4c6d-8e9f-a0b1c2d3e4f5';

  test("another order's link ends every wait (iOS: closing from code fires no browserFinished)", async () => {
    const { controller, browser, refresh, openUrl } = setup();
    const onOpenOrder = vi.fn();
    await controller.init(onOpenOrder);
    const paid = controller.pay(ID, URL);
    await flush();

    openUrl(`${SCHEME}://orders/${OTHER}`);
    await expect(paid).resolves.toMatchObject({ status: 'confirmed' });
    expect(browser.close).toHaveBeenCalled();
    /* The other order opens and is checked too. */
    expect(onOpenOrder).toHaveBeenCalledWith(OTHER);
    expect(refresh).toHaveBeenCalledWith(ID);
    expect(refresh).toHaveBeenCalledWith(OTHER);
  });

  test('two waits on the same order (checkout, then Pay now) both end with its link', async () => {
    const { controller, openUrl } = setup();
    await controller.init(vi.fn());
    const first = controller.pay(ID, URL);
    await flush();
    const second = controller.pay(ID, URL);
    await flush();

    openUrl(`${SCHEME}://orders/${ID}`);
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
  });

  test('a malformed link is ignored, it does not throw in the listener', async () => {
    const { controller, openUrl } = setup();
    const onOpenOrder = vi.fn();
    await controller.init(onOpenOrder);
    expect(() => openUrl(`${SCHEME}://orders/%E0%A4%A`)).not.toThrow();
    expect(onOpenOrder).not.toHaveBeenCalled();
  });

  test('says whether it can wait for the guest (native) or not (web)', () => {
    expect(setup().controller.native).toBe(true);
    expect(setup({ native: false }).controller.native).toBe(false);
  });
});

describe('deep link with no payment in progress', () => {
  test('opens the order tracking and checks its payment', async () => {
    const { controller, refresh, openUrl } = setup();
    const onOpenOrder = vi.fn();
    await controller.init(onOpenOrder);

    openUrl(`${SCHEME}://orders/${ID}`);
    expect(onOpenOrder).toHaveBeenCalledWith(ID);
    await flush();
    expect(refresh).toHaveBeenCalledWith(ID);
  });

  test('other links are ignored; init twice installs one listener and keeps the latest target', async () => {
    const { controller, app, refresh, openUrl } = setup();
    const first = vi.fn();
    const second = vi.fn();
    await controller.init(first);
    await controller.init(second);
    expect(app.addListener).toHaveBeenCalledTimes(1);

    openUrl('https://evil.example/orders/x');
    expect(second).not.toHaveBeenCalled();
    openUrl(`${SCHEME}://orders/${ID}`);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(ID);
    await flush();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('web: no listener at all', async () => {
    const { controller, app } = setup({ native: false });
    await controller.init(vi.fn());
    expect(app.addListener).not.toHaveBeenCalled();
  });
});

describe('isTrustedCheckoutUrl', () => {
  test.each([
    ['https://square.link/u/abc', true],
    ['https://checkout.square.site/x', false],
    ['https://sandbox.square.link/u/abc', true],
    ['https://connect.squareupsandbox.com/checkout/x', true],
    ['https://squareup.com/checkout/x', true],
    ['http://square.link/u/abc', false],
    ['javascript:alert(1)', false],
    ['https://evilsquare.link/u/abc', false],
    ['https://square.link.evil.example/u', false],
    ['not a url', false],
  ])('%s → %s', (url, trusted) => {
    expect(isTrustedCheckoutUrl(url)).toBe(trusted);
  });

  test('an untrusted link is never opened; the order is checked instead', async () => {
    const { controller, browser, refresh } = setup();
    await controller.pay(ID, 'javascript:alert(1)');
    expect(browser.open).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith(ID);
  });
});
