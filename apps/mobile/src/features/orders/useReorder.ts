import { useCallback, useRef, useState } from 'react';
import type { ApiOrder } from '../../api/types';
import { useToast } from '../../components/feedback/toastContext';
import { t } from '../../i18n';
import { useAppState } from '../appStateContext';
import { loadMenu } from '../menu/useMenu';
import { rebuildOrderLines } from './reorder';

/**
 * One-tap reorder: waits for the menu, adds what can still be ordered on top
 * of the current cart, says what was added (and what was left out) and hands
 * over to `onDone` — the cart. Nothing added means an error toast and no
 * navigation. A second tap while one runs is ignored.
 */
export const useReorder = (onDone?: () => void) => {
  const { addLine } = useAppState();
  const { showToast } = useToast();
  const running = useRef(false);
  const [pendingId, setPendingId] = useState<string | undefined>();

  const reorder = useCallback(
    async (order: Pick<ApiOrder, 'id' | 'lines'>) => {
      if (running.current) return;
      running.current = true;
      setPendingId(order.id);
      try {
        const menu = await loadMenu();
        const { lines, skipped } = rebuildOrderLines(order, (id) =>
          id ? menu.products.find((product) => product.id === id) : undefined,
        );
        if (lines.length === 0) {
          showToast({ message: t('reorder.nothingAvailable'), tone: 'danger' });
          return;
        }
        lines.forEach((line) =>
          addLine(line.product, { optionIds: line.optionIds, quantity: line.quantity }),
        );
        const count = lines.reduce((sum, line) => sum + line.quantity, 0);
        const added = t(count === 1 ? 'reorder.addedOne' : 'reorder.addedOther', { count });
        const message =
          skipped > 0
            ? `${added} ${t(skipped === 1 ? 'reorder.skippedOne' : 'reorder.skippedOther', { count: skipped })}`
            : added;
        showToast({ message, tone: skipped > 0 ? 'warning' : 'success', duration: 4000 });
        onDone?.();
      } catch {
        showToast({ message: t('reorder.menuError'), tone: 'danger' });
      } finally {
        running.current = false;
        setPendingId(undefined);
      }
    },
    [addLine, showToast, onDone],
  );

  return { reorder, pendingId, busy: pendingId !== undefined };
};
