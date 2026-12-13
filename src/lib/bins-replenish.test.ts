import { describe, expect, it } from 'vitest';
import { faceLevel, needsRefill, planRefill, type ReserveRow } from './bins-replenish';

const face = (over: Partial<Parameters<typeof faceLevel>[0] & { min: number; max: number }> = {}) => ({ onHand: 4, allocated: 0, inbound: 0, min: 10, max: 30, ...over });
const row = (binId: string, onHand: number, over: Partial<ReserveRow> = {}): ReserveRow => ({ binId, lotId: null, onHand, allocated: 0, unavailable: false, expiresOn: null, ...over });
const today = '2026-12-13';

describe('when a face is due', () => {
  it('counts what is held for picks against it and what is on its way for it', () => {
    expect(faceLevel(face({ onHand: 12, allocated: 5, inbound: 3 }))).toBe(10);
    expect(needsRefill(face({ onHand: 12, allocated: 5 }))).toBe(true);
    expect(needsRefill(face({ onHand: 12, allocated: 5, inbound: 3 }))).toBe(false);
  });
  it('never refills a face with no minimum', () => expect(needsRefill(face({ min: 0, onHand: 0 }))).toBe(false));
});

describe('bringing the face up to its maximum', () => {
  it('takes the soonest expiry first, then the nearest bin, so older dates are not buried', () => {
    const r = planRefill({ face: face(), today, reserve: [row('far', 50, { expiresOn: '2027-06-01' }), row('soon', 10, { expiresOn: '2027-01-10', pickSequence: 9 }), row('undated', 50)] });
    expect(r.moves.map((m) => [m.binId, m.quantity])).toEqual([['soon', 10], ['far', 16]]);
    expect(r.wanted).toBe(26);
    expect(r.short).toBe(0);
  });
  it('leaves out stock that cannot be sold, is past its date or is held, and says how much it could not supply', () => {
    const r = planRefill({ face: face(), today, reserve: [row('held', 20, { allocated: 18 }), row('quarantine', 50, { unavailable: true }), row('old', 50, { expiresOn: '2026-12-01' }), row('ok', 5)] });
    expect(r.moves.map((m) => [m.binId, m.quantity])).toEqual([['held', 2], ['ok', 5]]);
    expect(r.moves.reduce((n, m) => n + m.quantity, 0)).toBe(7);
    expect(r.short).toBe(19);
  });
  it('fills in whole packs when asked, and still fills a part when less than a pack is wanted', () => {
    const r = planRefill({ face: face({ onHand: 4, max: 30 }), today, wholePack: 12, reserve: [row('a', 100)] });
    expect(r.moves).toEqual([expect.objectContaining({ quantity: 24 })]);
    const small = planRefill({ face: face({ onHand: 4, min: 10, max: 11 }), today, wholePack: 12, reserve: [row('a', 100)] });
    expect(small.moves).toEqual([expect.objectContaining({ quantity: 7 })]);
  });
  it('does nothing when the face is not due', () => expect(planRefill({ face: face({ onHand: 25 }), today, reserve: [row('a', 9)] })).toEqual({ moves: [], short: 0, wanted: 0 }));
});
