import { describe, expect, it } from 'vitest';
import { checkPackLine, isUnitScan, roomOnPallets, shrinkPlan, unitCodeOf, unitPayload } from './handling-units';

describe('handling units', () => {
  it('reads a label and a typed code the same way, and tells a pallet from a bin', () => {
    expect(unitCodeOf(unitPayload('HU-0000012'))).toBe('HU-0000012');
    expect(unitCodeOf(' hu-0000012 ')).toBe('HU-0000012');
    expect(isUnitScan('qsell:hu:HU-0000012')).toBe(true);
    expect(isUnitScan('hu-0000012')).toBe(true);
    expect(isUnitScan('qsell:bin:B0000123')).toBe(false);
    expect(isUnitScan('A-1')).toBe(false);
  });
  it('takes the excess off the newest lines first and leaves the rest alone', () => {
    const lines = [{ id: 'a', quantity: 10 }, { id: 'b', quantity: 6 }];
    expect(shrinkPlan(lines, 16)).toEqual([]);
    expect(shrinkPlan(lines, 12)).toEqual([{ id: 'b', to: 2 }]);
    expect(shrinkPlan(lines, 3)).toEqual([{ id: 'b', to: 0 }, { id: 'a', to: 3 }]);
    expect(shrinkPlan(lines, 0)).toEqual([{ id: 'b', to: 0 }, { id: 'a', to: 0 }]);
    expect(shrinkPlan([{ id: 'a', quantity: 0.3 }, { id: 'b', quantity: 0.6 }], 0.8)).toEqual([{ id: 'b', to: 0.5 }]);
  });
  it('never lets pallets claim more than the bin holds', () => {
    expect(roomOnPallets(10, 4, 6)).toEqual({ ok: true });
    expect(roomOnPallets(10, 4, 7)).toMatchObject({ ok: false, room: 6 });
    expect(roomOnPallets(10, 10, 1)).toMatchObject({ ok: false, error: 'Everything of this in the bin is already on a pallet.' });
  });
  it('checks a line to put on a pallet', () => {
    expect(checkPackLine({ productId: 'p', lotId: '', quantity: '12' })).toEqual({ ok: true, quantity: 12 });
    expect(checkPackLine({ productId: '', lotId: '', quantity: '12' }).ok).toBe(false);
    expect(checkPackLine({ productId: 'p', lotId: '', quantity: '0' }).ok).toBe(false);
    expect(checkPackLine({ productId: 'p', lotId: '', quantity: '1.0005' }).ok).toBe(false);
    expect(checkPackLine({ productId: 'p', lotId: '', quantity: '' }).ok).toBe(false);
  });
});
