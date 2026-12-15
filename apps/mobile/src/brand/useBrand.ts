import { useEffect, useSyncExternalStore } from 'react';
import { getTenant } from '../api/endpoints';
import { brandStore } from './brandStore';
import { HAS_BRAND } from './runtime';
import type { BrandState } from './runtime';

/** The brand as it is right now; re-renders when `/api/tenant` changes it. */
export const useBrand = (): BrandState =>
  useSyncExternalStore(brandStore.subscribe, brandStore.get);

/**
 * Refreshes the brand from `GET /api/tenant` once per app start. A failure is
 * silent: the cached or built-in brand stays, and the screens that need the
 * API show their own retry. It is tried again when the connection comes back or
 * the app returns to the foreground (e.g. after signing in to a wifi portal),
 * until one answer arrives.
 */
export const useTenantRefresh = (): void => {
  useEffect(() => {
    if (!HAS_BRAND) return undefined;
    const controller = new AbortController();
    let loading = false;
    let done = false;
    const load = () => {
      if (loading || done || controller.signal.aborted) return;
      loading = true;
      getTenant(controller.signal).then(
        (tenant) => {
          done = true;
          brandStore.applyTenant(tenant);
        },
        () => {
          loading = false;
        },
      );
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    load();
    window.addEventListener('online', load);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      window.removeEventListener('online', load);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
};
