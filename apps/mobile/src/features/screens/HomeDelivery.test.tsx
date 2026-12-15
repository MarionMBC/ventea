import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type * as Runtime from '../../brand/runtime';
import { ToastProvider } from '../../components/feedback/ToastProvider';
import { AppStateProvider } from '../AppStateProvider';
import { resetMenuCache } from '../menu/useMenu';
import { HomeScreen } from './HomeScreen';

/*
 * TASK-043: the delivery marketplaces of the build's brand on Home. The menu request
 * never answers (loading) or fails: the links are there anyway.
 */
const brand = vi.hoisted(() => ({ isBuildBrand: true }));
vi.mock('../../brand/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof Runtime>();
  return {
    ...actual,
    get IS_BUILD_BRAND() {
      return brand.isBuildBrand;
    },
    BUILD_BRAND: {
      ...actual.BUILD_BRAND,
      delivery: [
        { name: 'DoorDash', url: 'https://order.online/store/50617091' },
        { name: 'Uber Eats', url: 'https://www.ubereats.com/store/x' },
      ],
    },
  };
});

const renderHome = (fetchImpl: () => Promise<Response>) => {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  render(
    <ToastProvider>
      <AppStateProvider>
        <HomeScreen />
      </AppStateProvider>
    </ToastProvider>,
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
  resetMenuCache();
  brand.isBuildBrand = true;
});

describe('Home delivery links', () => {
  test('shown while the menu is still loading, hidden while searching', () => {
    renderHome(() => new Promise<Response>(() => undefined));
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^DoorDash/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Uber Eats/ })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search the menu'), {
      target: { value: 'chicken' },
    });
    expect(screen.queryByRole('heading', { name: 'Delivery' })).not.toBeInTheDocument();
  });

  test('shown when the menu fails to load', async () => {
    renderHome(() => Promise.reject(new TypeError('offline')));
    expect(await screen.findByText('We could not load the menu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^DoorDash/ })).toBeInTheDocument();
  });

  test('another brand previewed on this build never gets these links', () => {
    brand.isBuildBrand = false;
    renderHome(() => new Promise<Response>(() => undefined));
    expect(screen.queryByRole('heading', { name: 'Delivery' })).not.toBeInTheDocument();
  });
});
