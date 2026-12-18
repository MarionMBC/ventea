import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { sessionStore } from '../../api/session';
import type { QrScan } from '../../native/scanQr';
import { AuthProvider } from '../auth/AuthProvider';
import { ProfileScreen } from './ProfileScreen';

/*
 * Counter QR (TASK-048): with `qrScanPoints` > 0 the native app offers "Scan the counter QR".
 * The camera is mocked; the API answers drive the message the customer reads.
 */

const native = vi.hoisted(() => ({
  canScan: true,
  scan: vi.fn<(instructions: string) => Promise<QrScan>>(),
}));

vi.mock('../../native/scanQr', () => ({
  canScanQr: () => native.canScan,
  scanQr: native.scan,
}));

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const customer = {
  id: 'c-1',
  email: 'jordan@example.com',
  firstName: 'Jordan',
  lastName: 'Reyes',
  phone: null,
};

let claimResponse: () => Response;
let balance = 120;
const claims: unknown[] = [];

const mockApi = ({ qrScanPoints, me = customer }: { qrScanPoints?: number; me?: object }) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/me')) return json(200, me);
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
            isEnabled: true,
            pointsPerCurrencyUnit: 1,
            redemptionValueCents: 1,
            minPointsToRedeem: 100,
            signupBonusPoints: 0,
            ...(qrScanPoints === undefined ? {} : { qrScanPoints }),
          },
        });
      }
      if (url.endsWith('/api/rewards/balance'))
        return json(200, { customerId: 'c-1', balance, lifetimeEarned: balance });
      if (url.endsWith('/api/rewards/ledger')) return json(200, []);
      if (url.endsWith('/api/rewards/qr/claim')) {
        claims.push(JSON.parse(String(init?.body)));
        return claimResponse();
      }
      return json(404, { message: 'Not found' });
    }),
  );
};

beforeEach(() => {
  sessionStore.set({ accessToken: 'access', refreshToken: 'refresh', customer });
  native.canScan = true;
  native.scan.mockReset();
  claims.length = 0;
  balance = 120;
});

afterEach(() => {
  act(() => sessionStore.clear('signed-out'));
  vi.unstubAllGlobals();
});

const renderProfile = () =>
  render(
    <AuthProvider>
      <ProfileScreen />
    </AuthProvider>,
  );

const scanButton = () => screen.findByRole('button', { name: 'Scan the counter QR' });

describe('counter QR points (TASK-048)', () => {
  test('scan → the API credits → success message and the new balance', async () => {
    mockApi({ qrScanPoints: 50 });
    native.scan.mockResolvedValue({ status: 'scanned', text: 'VQ1.1.abc' });
    claimResponse = () => {
      balance = 170;
      return json(200, { points: 50, balance: 170 });
    };
    renderProfile();
    expect(await screen.findByText(/Earn 50 points once a day/)).toBeInTheDocument();
    fireEvent.click(await scanButton());
    expect(await screen.findByText('+50 points! You now have 170.')).toBeInTheDocument();
    expect(claims).toEqual([{ token: 'VQ1.1.abc' }]);
    expect(native.scan).toHaveBeenCalledWith(expect.stringMatching(/Point the camera/));
    expect(await screen.findByText('170')).toBeInTheDocument();
  });

  test.each([
    [409, 'QR_ALREADY_CLAIMED_TODAY', 'You already got today’s QR points. Come back tomorrow.'],
    [400, 'QR_EXPIRED', 'That code expired. Scan the one on the screen now.'],
    [400, 'QR_INVALID', 'That QR isn’t ours. Scan the one at the register.'],
    [409, 'QR_DISABLED', 'QR points are off right now.'],
    [403, 'QR_GUEST_NOT_ALLOWED', 'Create an account to earn points with the QR.'],
    [429, undefined, 'Too many tries. Wait a minute and try again.'],
    [500, undefined, 'We couldn’t add your points. Try again.'],
  ])('API %i %s → tells the customer why', async (status, code, message) => {
    mockApi({ qrScanPoints: 50 });
    native.scan.mockResolvedValue({ status: 'scanned', text: 'VQ1.1.abc' });
    claimResponse = () => json(status, { statusCode: status, message: 'x', error: 'x', code });
    renderProfile();
    fireEvent.click(await scanButton());
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  test('cancelled camera: nothing is sent; denied camera: asks for the permission', async () => {
    mockApi({ qrScanPoints: 50 });
    native.scan.mockResolvedValueOnce({ status: 'cancelled' });
    renderProfile();
    fireEvent.click(await scanButton());
    await act(async () => {});
    expect(claims).toEqual([]);
    expect(screen.queryByRole('status', { name: /points/ })).toBeNull();

    native.scan.mockResolvedValueOnce({ status: 'denied' });
    fireEvent.click(await scanButton());
    expect(
      await screen.findByText('Allow camera access in Settings to scan the QR.'),
    ).toBeInTheDocument();
    expect(claims).toEqual([]);
  });

  test('no button without QR points, on an older API, or outside the native app', async () => {
    mockApi({ qrScanPoints: 0 });
    const { unmount } = renderProfile();
    expect(await screen.findByText('Points activity')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan the counter QR' })).toBeNull();
    unmount();

    mockApi({});
    const older = renderProfile();
    expect(await screen.findByText('Points activity')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan the counter QR' })).toBeNull();
    older.unmount();

    native.canScan = false;
    mockApi({ qrScanPoints: 50 });
    renderProfile();
    expect(await screen.findByText('Points activity')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan the counter QR' })).toBeNull();
  });

  test('a guest (TASK-047) never gets the button: no account to keep the points', async () => {
    const guest = { ...customer, isGuest: true };
    act(() =>
      sessionStore.set({ accessToken: 'access', refreshToken: 'refresh', customer: guest }),
    );
    mockApi({ qrScanPoints: 50, me: guest });
    renderProfile();
    expect(await screen.findByText('You are ordering as a guest')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan the counter QR' })).toBeNull();
    expect(screen.queryByText(/Earn 50 points once a day/)).toBeNull();
  });
});
