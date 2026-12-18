import { api } from './client';
import type {
  ApiOrder,
  AuthResponse,
  Device,
  RegisterDeviceInput,
  CreateOrderInput,
  Customer,
  GuestCheckoutInput,
  Location,
  LoginInput,
  PublicMenu,
  RegisterInput,
  RewardBalance,
  RewardLedgerEntry,
  RewardQrClaimResult,
  SocialProvider,
  SocialSignInInput,
  Tenant,
  UpdateMeInput,
} from './types';

/**
 * One function per endpoint the app uses.
 * Screens call these, never `api.request` with a hand-written path, so the
 * whole HTTP surface of the app reads top to bottom in this file.
 */

const PUBLIC = { auth: false } as const;

/* Auth — public by definition: a 401 here is a wrong password, not an expired token. */
export const register = (input: RegisterInput) =>
  api.post<AuthResponse>('/api/auth/register', input, PUBLIC);
export const login = (input: LoginInput) =>
  api.post<AuthResponse>('/api/auth/login', input, PUBLIC);
/** Guest checkout (TASK-047): a session of its own, answered like the login; 409 if the email has an account. */
export const guestCheckout = (input: GuestCheckoutInput) =>
  api.post<AuthResponse>('/api/auth/guest', input, PUBLIC);
/** Google / Apple (TASK-050): signs in, or creates the account the first time. 404 if the brand has it off. */
export const socialSignIn = (provider: SocialProvider, input: SocialSignInInput) =>
  api.post<AuthResponse>(`/api/auth/${provider}`, input, PUBLIC);

/* Customer */
export const getMe = (signal?: AbortSignal) => api.get<Customer>('/api/me', { signal });
export const updateMe = (input: UpdateMeInput) => api.patch<Customer>('/api/me', input);
/** Deletes the account (App Store 5.1.1(v)); 409 while an order is in progress. */
export const deleteMe = () => api.delete<void>('/api/me');

/* Tenant and catalogue — public */
export const getTenant = (signal?: AbortSignal) =>
  api.get<Tenant>('/api/tenant', { ...PUBLIC, signal });
export const getLocations = (signal?: AbortSignal) =>
  api.get<Location[]>('/api/locations', { ...PUBLIC, signal });
export const getMenu = (locationId?: string, signal?: AbortSignal) =>
  api.get<PublicMenu>(
    locationId ? `/api/menu?locationId=${encodeURIComponent(locationId)}` : '/api/menu',
    { ...PUBLIC, signal },
  );

/* Orders */
/**
 * Places an order. The idempotency key makes retries safe: the API answers a
 * repeated key (same body) with the order it already created.
 */
export const createOrder = (input: CreateOrderInput, idempotencyKey: string) =>
  api.post<ApiOrder>('/api/orders', input, { headers: { 'Idempotency-Key': idempotencyKey } });
export const listOrders = (signal?: AbortSignal) => api.get<ApiOrder[]>('/api/orders', { signal });
export const getOrder = (id: string, signal?: AbortSignal) =>
  api.get<ApiOrder>(`/api/orders/${encodeURIComponent(id)}`, { signal });
export const cancelOrder = (id: string) =>
  api.post<ApiOrder>(`/api/orders/${encodeURIComponent(id)}/cancel`);
/**
 * Asks the API to check the order's online payment with the provider now (TASK-039), instead of
 * waiting for its webhook. Answers the order as it is after the check (paid ⇒ `confirmed`).
 */
export const refreshOrderPayment = (id: string) =>
  api.post<ApiOrder>(`/api/orders/${encodeURIComponent(id)}/payment/refresh`);

/* Rewards */
export const getRewardBalance = (signal?: AbortSignal) =>
  api.get<RewardBalance>('/api/rewards/balance', { signal });
export const getRewardLedger = (signal?: AbortSignal) =>
  api.get<RewardLedgerEntry[]>('/api/rewards/ledger', { signal });
/** Sends the text read from the counter QR (TASK-048); the API credits it once a day. */
export const claimRewardQr = (token: string) =>
  api.post<RewardQrClaimResult>('/api/rewards/qr/claim', { token });

/* Devices (push, TASK-016) */
/** Upserts this device's push token for the signed-in customer. */
export const registerDevice = (input: RegisterDeviceInput) =>
  api.post<Device>('/api/devices', input);
export const deleteDevice = (id: string) =>
  api.delete<void>(`/api/devices/${encodeURIComponent(id)}`);
