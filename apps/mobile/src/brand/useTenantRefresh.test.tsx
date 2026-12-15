import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Tenant } from '../api/types';

const api = vi.hoisted(() => ({ getTenant: vi.fn<(signal?: AbortSignal) => Promise<Tenant>>() }));
const store = vi.hoisted(() => ({ applyTenant: vi.fn() }));
vi.mock('../api/endpoints', () => api);
vi.mock('./brandStore', () => ({
  brandStore: { ...store, get: () => ({}), subscribe: () => () => undefined },
}));
vi.mock('./runtime', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HAS_BRAND: true,
}));

const { useTenantRefresh } = await import('./useBrand');
const TENANT = { slug: 'x' } as Tenant;
const flush = () => act(async () => undefined);

afterEach(() => {
  api.getTenant.mockReset();
  store.applyTenant.mockReset();
});

describe('useTenantRefresh', () => {
  test('a failed load is tried again when the connection comes back, then stops', async () => {
    api.getTenant.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(TENANT);
    renderHook(() => useTenantRefresh());
    await flush();
    expect(store.applyTenant).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('online'));
    await flush();
    expect(store.applyTenant).toHaveBeenCalledWith(TENANT);

    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(api.getTenant).toHaveBeenCalledTimes(2);
  });

  test('returning to the foreground retries too; unmounting stops listening', async () => {
    api.getTenant.mockRejectedValueOnce(new Error('portal')).mockResolvedValue(TENANT);
    const { unmount } = renderHook(() => useTenantRefresh());
    await flush();
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(store.applyTenant).toHaveBeenCalledTimes(1);

    api.getTenant.mockClear();
    unmount();
    window.dispatchEvent(new Event('online'));
    expect(api.getTenant).not.toHaveBeenCalled();
  });
});
