import { ApiError } from '../../api/client';
import type { ApiOrder } from '../../api/types';
import { ORDER_ALREADY_PAID } from './placeOrder';

/**
 * Guest actions on an order waiting for its online payment (TASK-039). The poll can be seconds
 * behind the provider (the webhook not in yet), so both ask the API to check the payment before
 * acting on "unpaid".
 */

/** What became of a cancel request on an unpaid order. */
export type UnpaidCancel =
  | { outcome: 'cancelled' }
  /** Paid (or settled) in the meantime: nothing was cancelled, show the order as it is. */
  | { outcome: 'not_unpaid'; order: Pick<ApiOrder, 'code' | 'status'> };

export interface UnpaidDeps {
  refresh: (orderId: string) => Promise<ApiOrder>;
  cancel: (orderId: string) => Promise<ApiOrder>;
}

/**
 * Cancels an unpaid order only if the payment check still says unpaid. A 409
 * `ORDER_ALREADY_PAID` from the API (it found the payment while cancelling) is the same news,
 * not a failure. Any other error passes through.
 */
export const cancelUnlessPaid = async (
  order: Pick<ApiOrder, 'id' | 'code'>,
  deps: UnpaidDeps,
): Promise<UnpaidCancel> => {
  const checked = await deps.refresh(order.id);
  if (checked.status !== 'pending_payment') return { outcome: 'not_unpaid', order: checked };
  try {
    await deps.cancel(order.id);
    return { outcome: 'cancelled' };
  } catch (error) {
    if (error instanceof ApiError && error.code === ORDER_ALREADY_PAID) {
      return { outcome: 'not_unpaid', order: { code: order.code, status: 'confirmed' } };
    }
    throw error;
  }
};

/** Where "Pay now" goes: the checkout link, or the order itself if it is no longer unpaid. */
export type PayNowTarget =
  | { kind: 'link'; url: string }
  | { kind: 'settled'; order: Pick<ApiOrder, 'code' | 'status'> }
  | { kind: 'missing' };

/** The link the last read carried, else the payment check's (which may say it was paid). */
export const payNowTarget = async (
  order: { id: string; paymentUrl?: string },
  refresh: UnpaidDeps['refresh'],
): Promise<PayNowTarget> => {
  if (order.paymentUrl) return { kind: 'link', url: order.paymentUrl };
  const checked = await refresh(order.id);
  if (checked.status !== 'pending_payment') return { kind: 'settled', order: checked };
  const url = checked.payment?.checkoutUrl;
  return url ? { kind: 'link', url } : { kind: 'missing' };
};
