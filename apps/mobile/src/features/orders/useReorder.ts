import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiOrder } from '../../api/types';
import { useToast } from '../../components/feedback/toastContext';
import { t } from '../../i18n';
import { useAppState } from '../appStateContext';
import { cartLineKey } from '../cartLine';
import { loadMenu } from '../menu/useMenu';
import { rebuildOrderLines } from './reorder';

/**
 * One-tap reorder: waits for the menu, adds what can still be ordered on top
 * of the current cart, says what was added (and what was left out) and hands
 * over to `onDone` — the cart. Both figures are units, and "added" is what
 * really entered the cart (a line is capped at 99). Nothing added means an
 * error toast and no navigation; neither is there navigation if the screen
 * went away while the menu loaded. A second tap while one runs is ignored.
 */
export const useReorder = (onDone?: () => void) => {
  const { addLine, lines: cartLines } = useAppState();
  const { showToast } = useToast();
  const running = useRef(false);
  const mounted = useRef(true);
  const cartRef = useRef(cartLines);
  useEffect(() => {
    cartRef.current = cartLines;
  }, [cartLines]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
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
        /* What the cart will really hold: lines merge by key and cap at 99. */
        const held = new Map(cartRef.current.map((line) => [line.id, line.quantity]));
        let count = 0;
        lines.forEach((line) => {
          const key = cartLineKey(line.product.id, line.optionIds);
          const before = held.get(key) ?? 0;
          const after = Math.min(99, before + line.quantity);
          held.set(key, after);
          count += after - before;
          addLine(line.product, { optionIds: line.optionIds, quantity: line.quantity });
        });
        if (count === 0) {
          showToast({ message: t('reorder.alreadyInCart'), tone: 'warning' });
          return;
        }
        const added = t(count === 1 ? 'reorder.addedOne' : 'reorder.addedOther', { count });
        const message =
          skipped > 0
            ? `${added} ${t(skipped === 1 ? 'reorder.skippedOne' : 'reorder.skippedOther', { count: skipped })}`
            : added;
        /* On top: the cart opens next and its footer (CHECKOUT) sits where a bottom toast goes. */
        showToast({
          message,
          tone: skipped > 0 ? 'warning' : 'success',
          duration: 4000,
          position: 'top',
        });
        if (mounted.current) onDone?.();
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
