/**
 * Wire types of the Ventea API, mirrored from the zod contracts in
 * `@ventea/shared` (`packages/shared/src/contracts/*`).
 *
 * Mirrored rather than imported: the app must keep working against an API one
 * release behind or ahead of it, so fields added later (TASK-016: `accentColor`,
 * `iconUrl`) are optional here and every reader degrades when they are absent.
 *
 * Two rules carried over from the contracts:
 * - money always travels as integer cents (`*Cents`), never as a float;
 * - dates travel as ISO strings (zod's `coerce.date()` serialises them so),
 *   which is why every date below is a `string`.
 */

/* ── Domain vocabulary (domain/enums.ts) ─────────────────────────────── */

export type ApiOrderStatus =
  'draft' | 'pending_payment' | 'confirmed' | 'preparing' | 'ready' | 'completed' | 'cancelled';

/** Statuses an order can no longer leave. */
export const TERMINAL_ORDER_STATUSES: readonly ApiOrderStatus[] = ['completed', 'cancelled'];

export type FulfillmentType = 'pickup' | 'dine_in' | 'delivery';

export type PaymentStatus = 'pending' | 'authorized' | 'paid' | 'refunded' | 'failed';

export type RewardLedgerReason =
  | 'order_earned'
  | 'redemption'
  | 'manual_adjustment'
  | 'expiration'
  | 'signup_bonus'
  /** Counter QR scanned with the app (TASK-048). */
  | 'qr_scan';

/** Header the API reads the tenant from when there is no subdomain. */
export const TENANT_HEADER = 'X-Tenant-Slug';

/* ── Devices / push (TASK-016) ────────────────────────────────────── */

export type DevicePlatform = 'android' | 'ios' | 'web';

export interface RegisterDeviceInput {
  platform: DevicePlatform;
  pushToken: string;
}

export interface Device {
  id: string;
}

/* ── Errors ───────────────────────────────────────────────────────────── */

/** Uniform error body. Nest validation errors may carry a list of messages. */
export interface ApiErrorBody {
  statusCode: number;
  message: string | string[];
  error?: string;
  /** Stable code for the client, e.g. `MENU_CHANGED`, `PAYMENT_PROVIDER_UNAVAILABLE` (TASK-039). */
  code?: string;
}

/* ── Auth (contracts/auth.ts) ────────────────────────────────────────── */

/** The API never returns `passwordHash`. Names may be null on legacy accounts. */
export interface Customer {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  /**
   * Guest checkout session (TASK-047): no password and no points; `email` is
   * the contact email. Optional: a session saved before it existed is an account.
   */
  isGuest?: boolean;
}

export interface RegisterInput {
  email: string;
  /** 8 to 128 characters. */
  password: string;
  /** 1 to 80 characters. */
  firstName: string;
  lastName: string;
  /** 5 to 30 characters when present. */
  phone?: string;
}

/** Guest checkout (TASK-047): who to contact about the order; no password. */
export interface GuestCheckoutInput {
  /** 1 to 80 characters. */
  firstName: string;
  /** 1 to 80 characters when present. */
  lastName?: string;
  email: string;
  /** 5 to 30 characters when present. */
  phone?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

/** Sign in with Google / Apple (TASK-050): the provider's ID token, verified by the API. */
export type SocialProvider = 'google' | 'apple';

export interface SocialSignInInput {
  idToken: string;
  /** The nonce given to the provider; the token must carry the same one. */
  nonce: string;
  /** Apple sends the name only the first time, outside the token. */
  firstName?: string;
  lastName?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse extends TokenPair {
  customer: Customer;
}

export interface UpdateMeInput {
  firstName?: string;
  lastName?: string;
  /** null removes the phone. */
  phone?: string | null;
}

/* ── Tenant and locations (contracts/tenant.ts) ──────────────────────── */

export interface RewardProgram {
  isEnabled: boolean;
  /** Points earned per currency unit spent (may be fractional). */
  pointsPerCurrencyUnit: number;
  /** What one point is worth when redeemed. */
  redemptionValueCents: number;
  minPointsToRedeem: number;
  signupBonusPoints: number;
  /** Points for scanning the counter QR, once a day (TASK-048). 0 = off; absent on older APIs. */
  qrScanPoints?: number;
}

/** A catalog reward (TASK-023): redeemed at the counter for points. */
export interface RewardCatalogEntry {
  id: string;
  name: string;
  pointsCost: number;
  kind: 'item' | 'discount';
  menuItemId: string | null;
  discountCents: number | null;
}

export interface Tenant {
  slug: string;
  name: string;
  currency: string;
  branding: {
    primaryColor: string;
    secondaryColor: string;
    /** TASK-016; optional until every API in the field sends it. */
    accentColor?: string | null;
    /** Absolute media URL (relative `/api/media/...` tolerated). */
    logoUrl: string | null;
    /** TASK-016. */
    iconUrl?: string | null;
    appDisplayName: string | null;
  };
  rewardProgram: RewardProgram;
  /** Whether the customer can cancel an order from the app, and for how long. Older APIs omit it. */
  orderCancellation?: { enabled: boolean; windowMinutes: number | null };
  /** Active catalog rewards (TASK-023); missing on older APIs, empty with the programme off. */
  rewards?: RewardCatalogEntry[];
  /**
   * Online payment (TASK-039): `square` = orders are paid in the app with a Square payment link
   * before the kitchen gets them. null or missing (older APIs) = paid at the restaurant.
   */
  onlinePayment?: 'square' | null;
  /** Google / Apple sign-in on for the brand (TASK-050). Missing on older APIs: no buttons. */
  socialLogin?: { google: boolean; apple: boolean };
}

export interface OpeningHours {
  /** 0 = Sunday … 6 = Saturday. */
  day: number;
  opens: string;
  closes: string;
}

export interface Location {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  openingHours: OpeningHours[] | null;
  /** Takes orders (TASK-022). Missing from an older API = it does. */
  acceptsOrders?: boolean;
}

/* ── Catalog (contracts/catalog.ts) ──────────────────────────────────── */

export interface ModifierOption {
  id: string;
  name: string;
  /** May be negative (a removed ingredient with a discount). */
  priceDeltaCents: number;
  isAvailable: boolean;
}

export interface ModifierGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: ModifierOption[];
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePriceCents: number;
  /** Struck-through previous price; null when the item is not on offer. */
  compareAtPriceCents: number | null;
  /** Marketing badges: `popular`, `new`, `hot`, `combo`… */
  tags: string[];
  isAvailable: boolean;
  sortOrder: number;
  modifierGroups: ModifierGroup[];
}

export interface MenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  items: MenuItem[];
}

export interface PublicMenu {
  locationId: string;
  currency: string;
  categories: MenuCategory[];
}

/* ── Orders (contracts/orders.ts) ────────────────────────────────────── */

export interface CartLineInput {
  menuItemId: string;
  quantity: number;
  selectedOptionIds: string[];
  notes?: string;
}

/**
 * Order creation. There is deliberately no price anywhere in it: the API
 * recalculates every amount from its own catalogue.
 */
export interface CreateOrderInput {
  locationId: string;
  fulfillmentType: FulfillmentType;
  lines: CartLineInput[];
  scheduledFor?: string;
  redeemRewardPoints: number;
  customerNotes?: string;
}

export interface ApiOrderLine {
  id: string;
  /** null when the item was deleted from the menu after the order. */
  menuItemId: string | null;
  /** Name at purchase time: the menu changes, the order does not. */
  nameSnapshot: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  /** `id` is null when the option was deleted from the menu after the order. */
  selectedOptions: { id: string | null; nameSnapshot: string; priceDeltaCents: number }[];
  notes: string | null;
}

/** Hosted checkout of an order waiting for its online payment (TASK-039). */
export interface OrderPayment {
  provider: 'square';
  /** Square payment link, opened in the system browser; null once the order left `pending_payment`. */
  checkoutUrl: string | null;
  /** After this the API cancels the unpaid order. */
  expiresAt: string | null;
}

export interface ApiOrder {
  id: string;
  /** Short code the counter calls out, e.g. `DB-4821`. */
  code: string;
  status: ApiOrderStatus;
  paymentStatus: PaymentStatus;
  fulfillmentType: FulfillmentType;
  locationId: string;
  lines: ApiOrderLine[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  pointsEarned: number;
  pointsRedeemed: number;
  placedAt: string;
  scheduledFor: string | null;
  /** Orders paid online (TASK-038): stays after payment, with `checkoutUrl` null. Absent on older APIs. */
  payment?: OrderPayment | null;
}

/* ── Rewards (contracts/rewards.ts) ──────────────────────────────────── */

export interface RewardBalance {
  customerId: string;
  balance: number;
  lifetimeEarned: number;
}

/** `POST /api/rewards/qr/claim` (TASK-048): points just added and the new balance. */
export interface RewardQrClaimResult {
  points: number;
  balance: number;
}

export interface RewardLedgerEntry {
  id: string;
  /** Positive credits, negative debits. */
  points: number;
  reason: RewardLedgerReason;
  orderId: string | null;
  note: string | null;
  createdAt: string;
}
