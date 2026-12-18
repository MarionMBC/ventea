import type { ApiOrder } from '../../api/types';
import type { Product } from '../../types/product';
import { invalidGroups } from '../menu/pricing';
import type { FindProduct } from './mapOrder';

/** A past order line, ready for `addLine`: today's product, the same options and quantity. */
export interface ReorderLine {
  product: Product;
  optionIds: string[];
  quantity: number;
}

export interface RebuiltOrder {
  lines: ReorderLine[];
  /** Units (same measure as the quantities of `lines`) that can no longer be ordered as they were. */
  skipped: number;
}

const MAX_QUANTITY = 99;

const lineQuantity = (line: ApiOrder['lines'][number]): number =>
  Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(line.quantity) || 1));

const rebuildLine = (
  line: ApiOrder['lines'][number],
  findProduct: FindProduct,
): ReorderLine | undefined => {
  const product = findProduct(line.menuItemId ?? undefined);
  if (!product || product.soldOut) return undefined;

  const options = (product.optionGroups ?? []).flatMap((group) => group.options);
  const optionIds: string[] = [];
  for (const chosen of line.selectedOptions) {
    /* A deleted (null) or retired option: the guest would get something else. */
    const option = chosen.id ? options.find((candidate) => candidate.id === chosen.id) : undefined;
    if (!option || option.soldOut) return undefined;
    optionIds.push(option.id);
  }
  /* A group that became required, or changed its limits, cannot be guessed. */
  if (invalidGroups(product, optionIds).length > 0) return undefined;

  return { product, optionIds, quantity: lineQuantity(line) };
};

/**
 * "Reorder": a past order rebuilt against the menu as it is now. Same dish,
 * same options, same quantity; the price is today's (the cart prices it).
 * A line whose dish or any of its options left the menu or sold out is left
 * out whole (counted in units) — never replaced by a guess. Line notes are not carried: the cart
 * has no per-line notes and the app never writes them.
 */
export const rebuildOrderLines = (
  order: Pick<ApiOrder, 'lines'>,
  findProduct: FindProduct,
): RebuiltOrder => {
  const lines: ReorderLine[] = [];
  let skipped = 0;
  for (const line of order.lines) {
    const rebuilt = rebuildLine(line, findProduct);
    if (rebuilt) lines.push(rebuilt);
    else skipped += lineQuantity(line);
  }
  return { lines, skipped };
};
