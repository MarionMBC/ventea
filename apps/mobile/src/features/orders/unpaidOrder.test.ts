import { describe, expect, test, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type { ApiOrder } from '../../api/types';
import { cancelUnlessPaid } from './unpaidOrder';

const order = (status: ApiOrder['status'], extra: Partial<ApiOrder> = {}) =>
  ({ id: 'o-1', code: 'CH-1', status, ...extra }) as ApiOrder;

const deps = (refreshed: ApiOrder) => ({
  refresh: vi.fn(async () => refreshed),
  cancel: vi.fn(async () => order('cancelled')),
});

describe('cancelUnlessPaid', () => {
  test('still unpaid after the check → cancels', async () => {
    const d = deps(order('pending_payment'));
    await expect(cancelUnlessPaid({ id: 'o-1', code: 'CH-1' }, d)).resolves.toEqual({
      outcome: 'cancelled',
    });
    expect(d.refresh).toHaveBeenCalledWith('o-1');
    expect(d.cancel).toHaveBeenCalledWith('o-1');
  });

  test('paid seconds ago (webhook not in yet) → never cancels, answers the paid order', async () => {
    const d = deps(order('confirmed'));
    await expect(cancelUnlessPaid({ id: 'o-1', code: 'CH-1' }, d)).resolves.toMatchObject({
      outcome: 'not_unpaid',
      order: { status: 'confirmed' },
    });
    expect(d.cancel).not.toHaveBeenCalled();
  });

  test('409 ORDER_ALREADY_PAID from /cancel → the order is shown as paid, not as an error', async () => {
    const d = deps(order('pending_payment'));
    d.cancel.mockRejectedValueOnce(
      new ApiError(409, 'Ya está pagado', ['Ya está pagado'], 'ORDER_ALREADY_PAID'),
    );
    await expect(cancelUnlessPaid({ id: 'o-1', code: 'CH-1' }, d)).resolves.toEqual({
      outcome: 'not_unpaid',
      order: { code: 'CH-1', status: 'confirmed' },
    });
  });

  test('other errors pass through (the screen shows them)', async () => {
    const d = deps(order('pending_payment'));
    d.cancel.mockRejectedValueOnce(new ApiError(409, 'El pedido ya no se puede cancelar'));
    await expect(cancelUnlessPaid({ id: 'o-1', code: 'CH-1' }, d)).rejects.toMatchObject({
      status: 409,
    });
    const offline = deps(order('pending_payment'));
    offline.refresh.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await expect(cancelUnlessPaid({ id: 'o-1', code: 'CH-1' }, offline)).rejects.toMatchObject({
      status: 0,
    });
    expect(offline.cancel).not.toHaveBeenCalled();
  });
});
