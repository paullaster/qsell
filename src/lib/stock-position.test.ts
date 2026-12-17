import { describe, expect, it } from 'vitest';
import { afterTransfer, availableOf, shortfallWords, type StockPosition } from './stock-position';

const here: StockPosition = { onHand: 100, reserved: 30, onOrder: 50, available: 70 };
const there: StockPosition = { onHand: 5, reserved: 0, onOrder: 0, available: 5 };

describe('stock position', () => {
  it('available is on hand less reserved less what cannot be sold, never below zero', () => {
    expect(availableOf(100, 30, 10)).toBe(60);
    expect(availableOf(10, 30, 0)).toBe(0);
  });
  it('shows both places after the move', () => {
    expect(afterTransfer(here, there, 20)).toEqual({ fromAvailable: 50, toOnHand: 25, toAvailable: 25 });
    expect(afterTransfer(here, there, Number.NaN)).toEqual({ fromAvailable: 70, toOnHand: 5, toAvailable: 5 });
  });
  it('says plainly when more is asked than is free, and stays quiet otherwise', () => {
    expect(shortfallWords(here, 70, 'Main', 'kg')).toBeNull();
    expect(shortfallWords(here, 80, 'Main', 'kg')).toBe('Main can send 70 kg now; 30 kg is held for orders.');
    expect(shortfallWords({ ...here, available: 0, reserved: 0 }, 1, 'Main', '')).toBe('Main has nothing free to send.');
  });
});
