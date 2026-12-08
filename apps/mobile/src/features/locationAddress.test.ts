import { describe, expect, test } from 'vitest';
import { displayAddress } from './locationAddress';

describe('displayAddress', () => {
  test.each(['To be defined', 'por definir', '  TBD ', '', '-'])(
    'hides placeholder %j',
    (value) => {
      expect(displayAddress(value)).toBe('');
    },
  );

  test('hides null and undefined', () => {
    expect(displayAddress(null)).toBe('');
    expect(displayAddress(undefined)).toBe('');
  });

  test('keeps a real address, trimmed', () => {
    expect(displayAddress(' Blvd. Morazán, Tegucigalpa ')).toBe('Blvd. Morazán, Tegucigalpa');
  });
});
