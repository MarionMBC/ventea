import { App } from '@capacitor/app';
import type { URLOpenListenerEvent } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import type { PluginListenerHandle } from '@capacitor/core';
import { refreshOrderPayment } from '../api/endpoints';
import type { ApiOrder } from '../api/types';
import { BUILD_BRAND, IS_NATIVE } from '../brand/runtime';
import { ORDER_ID } from './push';

/**
 * Online payment of an order (TASK-039, `docs/square-integration.md`).
 *
 * - `pay` opens the provider's hosted checkout (Square payment link) in the system browser
 *   (SFSafariViewController / Custom Tabs) and waits until the guest comes back: the browser
 *   is closed (`browserFinished`) or the provider's return page opens the app's own URL scheme
 *   (`<bundleId>://orders/<id>`). Then it asks the API to check the payment
 *   (`POST /api/orders/:id/payment/refresh`) and answers the order as it is now.
 * - The deep link alone (the app was killed while the browser was open, or the guest opened
 *   the return page later) refreshes that order and opens its tracking.
 * - On the web preview there is no browser event to wait for: the link opens in a new tab and
 *   `pay` answers at once; tracking keeps polling the order (the API's webhook marks it paid).
 *
 * The card never touches the app: it is typed on the provider's page.
 */

/** The slice of `@capacitor/browser` this module uses, so tests can fake it. */
export interface BrowserPlugin {
  open: (options: { url: string }) => Promise<void>;
  close: () => Promise<void>;
  addListener: (event: 'browserFinished', listener: () => void) => Promise<PluginListenerHandle>;
}

/** The slice of `@capacitor/app` this module uses. */
export interface AppUrlPlugin {
  addListener: (
    event: 'appUrlOpen',
    listener: (event: URLOpenListenerEvent) => void,
  ) => Promise<PluginListenerHandle>;
}

export interface PaymentDeps {
  native: boolean;
  /** The app's URL scheme: the brand's bundle id (`tools/brand-app` registers it natively). */
  scheme: string;
  browser: BrowserPlugin;
  app: AppUrlPlugin;
  refresh: (orderId: string) => Promise<ApiOrder>;
}

export interface PaymentController {
  /**
   * Installs the deep-link listener once and sets where an order link goes. Calling it again
   * only replaces `onOpenOrder` (a remounted router passes its new `navigate`).
   */
  init: (onOpenOrder: (orderId: string) => void) => Promise<void>;
  /**
   * Opens the checkout of `orderId` and waits for the guest to come back. Answers the order
   * after the payment check, or undefined when there was nothing to wait for (web) or the
   * check failed (offline): the caller then shows the order as the API last said.
   */
  pay: (orderId: string, checkoutUrl: string) => Promise<ApiOrder | undefined>;
  /** Called with every order a payment check returned; answers the unsubscribe. */
  subscribe: (listener: (order: ApiOrder) => void) => () => void;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `<scheme>://orders/<id>` → id. Any other link, another scheme or an id that is not an order
 * id (UUID) gives null: a link from outside the app can only ever open an order's tracking.
 */
export const orderIdFromAppUrl = (url: string, scheme: string): string | null => {
  const match = new RegExp(`^${escapeRegExp(scheme)}://+orders/([^/?#]+)/?(?:[?#].*)?$`, 'i').exec(
    url.trim(),
  );
  const id = match?.[1] ? decodeURIComponent(match[1]) : null;
  return id && ORDER_ID.test(id) ? id : null;
};

export const createPaymentController = (deps: PaymentDeps): PaymentController => {
  let initialised = false;
  let openOrder: (orderId: string) => void = () => undefined;
  const listeners = new Set<(order: ApiOrder) => void>();
  /** Orders whose checkout is open, with what ends the wait (the deep link may come first). */
  const waiting = new Map<string, () => void>();

  const refresh = async (orderId: string): Promise<ApiOrder | undefined> => {
    try {
      const order = await deps.refresh(orderId);
      for (const listener of listeners) listener(order);
      return order;
    } catch {
      /* Offline or the API is down: the webhook still settles it, tracking polls. */
      return undefined;
    }
  };

  return {
    init: async (onOpenOrder) => {
      openOrder = onOpenOrder;
      if (!deps.native || initialised) return;
      initialised = true;
      try {
        await deps.app.addListener('appUrlOpen', (event) => {
          const orderId = orderIdFromAppUrl(event.url, deps.scheme);
          if (!orderId) return;
          /* iOS keeps SFSafariViewController on top of the app; Android has nothing to close. */
          void deps.browser.close().catch(() => undefined);
          const finish = waiting.get(orderId);
          if (finish) {
            finish();
            return;
          }
          openOrder(orderId);
          void refresh(orderId);
        });
      } catch {
        /* Without the listener the browser event and the webhook still settle the payment. */
      }
    },

    pay: async (orderId, checkoutUrl) => {
      if (!deps.native) {
        await deps.browser.open({ url: checkoutUrl }).catch(() => undefined);
        return undefined;
      }
      let finish: () => void = () => undefined;
      const back = new Promise<void>((resolve) => {
        finish = resolve;
      });
      waiting.set(orderId, finish);
      let handle: PluginListenerHandle | undefined;
      try {
        handle = await deps.browser.addListener('browserFinished', () => finish());
        await deps.browser.open({ url: checkoutUrl });
        await back;
      } catch {
        /* The browser could not open: the order stays waiting, tracking offers "Pay now". */
      } finally {
        waiting.delete(orderId);
        await handle?.remove().catch(() => undefined);
      }
      return refresh(orderId);
    },

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** The app-wide controller. */
export const payments = createPaymentController({
  native: IS_NATIVE,
  scheme: BUILD_BRAND.bundleId,
  browser: Browser,
  app: App,
  refresh: refreshOrderPayment,
});
