import { describe, expect, test } from 'vitest';
import type { ApiOrderLine } from '../../api/types';
import type { Product } from '../../types/product';
import { rebuildOrderLines } from './reorder';

const sandwich: Product = {
  id: 'p-sandwich',
  name: 'Hot chicken sandwich',
  shortDescription: '',
  description: '',
  categoryId: 'c-1',
  price: 13.5,
  tags: [],
  optionGroups: [
    {
      id: 'g-heat',
      name: 'Heat',
      kind: 'single',
      minSelect: 1,
      maxSelect: 1,
      options: [
        { id: 'o-mild', name: 'Mild', priceDeltaCents: 0 },
        { id: 'o-hot', name: 'Hot', priceDeltaCents: 0 },
      ],
    },
    {
      id: 'g-extras',
      name: 'Extras',
      kind: 'multi',
      minSelect: 0,
      maxSelect: 3,
      options: [
        { id: 'o-cheese', name: 'Cheese', priceDeltaCents: 150 },
        { id: 'o-bacon', name: 'Bacon', priceDeltaCents: 200, soldOut: true },
      ],
    },
  ],
};

const fries: Product = {
  id: 'p-fries',
  name: 'Fries',
  shortDescription: '',
  description: '',
  categoryId: 'c-2',
  price: 4,
  tags: [],
};

const menu = [sandwich, fries];
const findProduct = (id: string | undefined) => menu.find((product) => product.id === id);

const line = (overrides: Partial<ApiOrderLine> = {}): ApiOrderLine => ({
  id: 'ln-1',
  menuItemId: sandwich.id,
  nameSnapshot: 'Hot chicken sandwich',
  quantity: 2,
  /* An old price: the rebuilt line must not care. */
  unitPriceCents: 999,
  totalCents: 1998,
  selectedOptions: [
    { id: 'o-hot', nameSnapshot: 'Hot', priceDeltaCents: 0 },
    { id: 'o-cheese', nameSnapshot: 'Cheese', priceDeltaCents: 100 },
  ],
  notes: null,
  ...overrides,
});

describe('rebuildOrderLines', () => {
  test('everything still on the menu: same products, options and quantities, today’s product', () => {
    const result = rebuildOrderLines(
      {
        lines: [
          line(),
          line({ id: 'ln-2', menuItemId: fries.id, quantity: 1, selectedOptions: [] }),
        ],
      },
      findProduct,
    );
    expect(result.skipped).toBe(0);
    expect(result.lines).toEqual([
      { product: sandwich, optionIds: ['o-hot', 'o-cheese'], quantity: 2 },
      { product: fries, optionIds: [], quantity: 1 },
    ]);
    /* The current menu product, with its current price — never the snapshot. */
    expect(result.lines[0]!.product.price).toBe(13.5);
  });

  test('a deleted dish (null id or gone from the menu) is left out and counted', () => {
    const result = rebuildOrderLines(
      {
        lines: [
          line({ id: 'ln-1', menuItemId: null }),
          line({ id: 'ln-2', menuItemId: 'p-retired' }),
          line({ id: 'ln-3', menuItemId: fries.id, selectedOptions: [] }),
        ],
      },
      findProduct,
    );
    expect(result.skipped).toBe(4);
    expect(result.lines.map((rebuilt) => rebuilt.product.id)).toEqual([fries.id]);
  });

  test('skipped counts units, not lines', () => {
    const result = rebuildOrderLines(
      {
        lines: [
          line({ id: 'ln-1', menuItemId: 'p-retired', quantity: 3 }),
          line({ id: 'ln-2', menuItemId: 'p-retired', quantity: 250 }),
        ],
      },
      findProduct,
    );
    expect(result.skipped).toBe(102);
  });

  test('a sold-out dish is left out', () => {
    const result = rebuildOrderLines({ lines: [line()] }, (id) =>
      id === sandwich.id ? { ...sandwich, soldOut: true } : undefined,
    );
    expect(result).toEqual({ lines: [], skipped: 2 });
  });

  test('a deleted, retired or sold-out option leaves the whole line out', () => {
    const result = rebuildOrderLines(
      {
        lines: [
          line({
            id: 'ln-1',
            selectedOptions: [{ id: null, nameSnapshot: 'Hot', priceDeltaCents: 0 }],
          }),
          line({
            id: 'ln-2',
            selectedOptions: [
              { id: 'o-hot', nameSnapshot: 'Hot', priceDeltaCents: 0 },
              { id: 'o-ranch', nameSnapshot: 'Ranch', priceDeltaCents: 50 },
            ],
          }),
          line({
            id: 'ln-3',
            selectedOptions: [
              { id: 'o-mild', nameSnapshot: 'Mild', priceDeltaCents: 0 },
              { id: 'o-bacon', nameSnapshot: 'Bacon', priceDeltaCents: 200 },
            ],
          }),
        ],
      },
      findProduct,
    );
    expect(result).toEqual({ lines: [], skipped: 6 });
  });

  test('a required group that cannot be resolved leaves the line out', () => {
    /* Ordered before "Heat" was mandatory: no heat on the old line. */
    const result = rebuildOrderLines(
      {
        lines: [
          line({
            selectedOptions: [{ id: 'o-cheese', nameSnapshot: 'Cheese', priceDeltaCents: 150 }],
          }),
        ],
      },
      findProduct,
    );
    expect(result).toEqual({ lines: [], skipped: 2 });
  });

  test('quantities are kept and bounded to what the cart accepts; notes are not carried', () => {
    const result = rebuildOrderLines(
      {
        lines: [
          line({
            id: 'ln-1',
            menuItemId: fries.id,
            selectedOptions: [],
            quantity: 5,
            notes: 'extra salt',
          }),
          line({ id: 'ln-2', menuItemId: fries.id, selectedOptions: [], quantity: 250 }),
          line({ id: 'ln-3', menuItemId: fries.id, selectedOptions: [], quantity: 0 }),
        ],
      },
      findProduct,
    );
    expect(result.lines.map((rebuilt) => rebuilt.quantity)).toEqual([5, 99, 1]);
    expect(result.lines[0]).not.toHaveProperty('notes');
  });

  test('an empty order rebuilds to nothing', () => {
    expect(rebuildOrderLines({ lines: [] }, findProduct)).toEqual({ lines: [], skipped: 0 });
  });
});
