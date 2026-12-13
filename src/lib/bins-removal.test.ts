import { describe, expect, it } from 'vitest';
import type { ResolverBin } from './bins-resolver';
import { daysNeededForShare, minDaysFor, planRemoval, type RemovalStock } from './bins-removal';

const bin = (id: string, seq: number | null, over: Partial<ResolverBin> = {}): ResolverBin => ({
  id,
  fullCode: id.toUpperCase(),
  pickSequence: seq,
  isSystem: false,
  role: 'storage',
  blockInbound: false,
  blockOutbound: false,
  ...over,
});
const bins = (...list: ResolverBin[]) => new Map(list.map((b) => [b.id, b]));
const row = (binId: string, onHand: number, over: Partial<RemovalStock> = {}): RemovalStock => ({
  binId,
  lotId: null,
  onHand,
  allocated: 0,
  unavailable: false,
  expiresOn: null,
  ...over,
});
const base = { today: '2026-12-01', sellableOnly: true };

describe('soonest expiry first', () => {
  it('takes the batch that expires first, undated stock last, and says why', () => {
    const r = planRemoval({
      ...base,
      method: 'fefo',
      quantity: 7,
      bins: bins(bin('a', 1), bin('b', 2), bin('c', 3)),
      stock: [row('a', 5, { lotId: 'L1', lotCode: 'K2', expiresOn: '2027-03-01' }), row('b', 5, { lotId: 'L2', lotCode: 'K1', expiresOn: '2027-01-01' }), row('c', 5)],
    });
    expect(r.takes.map((t) => [t.binId, t.quantity])).toEqual([['b', 5], ['a', 2]]);
    expect(r.takes[0]?.why).toContain('soonest expiry');
    expect(r.short).toBe(0);
  });

  it('never takes a batch past its date or stock that is not for sale, and reports the rest as short', () => {
    const r = planRemoval({
      ...base,
      method: 'fefo',
      quantity: 10,
      bins: bins(bin('a', 1), bin('b', 2), bin('c', 3)),
      stock: [row('a', 4, { expiresOn: '2026-11-30' }), row('b', 4, { unavailable: true }), row('c', 3, { expiresOn: '2027-01-01' })],
    });
    expect(r.takes).toHaveLength(1);
    expect(r.takes[0]).toMatchObject({ binId: 'c', quantity: 3 });
    expect(r.short).toBe(7);
  });

  it('can take the stock of a bin that is not for sale when the movement is not a sale', () => {
    const r = planRemoval({ ...base, sellableOnly: false, method: 'fefo', quantity: 4, bins: bins(bin('a', 1)), stock: [row('a', 4, { unavailable: true })] });
    expect(r.short).toBe(0);
  });

  it('does not take what is already held for picking, and skips a bin blocked for taking out', () => {
    const r = planRemoval({
      ...base,
      method: 'fefo',
      quantity: 6,
      bins: bins(bin('a', 1), bin('b', 2, { blockOutbound: true })),
      stock: [row('a', 5, { allocated: 3 }), row('b', 9)],
    });
    expect(r.takes).toEqual([expect.objectContaining({ binId: 'a', quantity: 2 })]);
    expect(r.short).toBe(4);
  });
});

describe('the other methods', () => {
  const four = bins(bin('a', 4), bin('b', 1), bin('c', 3), bin('d', 2));
  const stock = [
    row('a', 5, { firstReceivedOn: '2026-01-10', lotId: 'A' }),
    row('b', 5, { firstReceivedOn: '2026-03-10', lotId: 'B', isPickFace: true }),
    row('c', 5, { firstReceivedOn: '2026-02-10', lotId: 'C' }),
    row('d', 2, { firstReceivedOn: '2026-04-10', lotId: 'D' }),
  ];
  const order = (method: Parameters<typeof planRemoval>[0]['method'], q: number, extra: Partial<Parameters<typeof planRemoval>[0]> = {}) =>
    planRemoval({ ...base, method, quantity: q, bins: four, stock, ...extra }).takes.map((t) => t.binId);

  it('oldest first follows the day the stock came in', () => expect(order('fifo', 12)).toEqual(['a', 'c', 'b']));
  it('newest first reverses it', () => expect(order('lifo', 7)).toEqual(['d', 'b']));
  it('nearest follows the walking order', () => expect(order('nearest', 11)).toEqual(['b', 'd', 'c']));
  it('pick face first takes the face, then the reserve by soonest expiry', () => expect(order('pick_face_first', 8)).toEqual(['b', 'a']));
  it('empties whole bins first, so fewer bins are left part-full', () => {
    // 7 wanted: a whole 5-unit bin and the whole 2-unit bin are cleared, so no bin is left part-full.
    const r = planRemoval({ ...base, method: 'fewest_bins', quantity: 7, bins: four, stock });
    expect(r.takes.map((t) => [t.binId, t.quantity])).toEqual([['a', 5], ['d', 2]]);
  });
  it('takes whole bulk packs first, then loose units', () => {
    const r = planRemoval({ ...base, method: 'whole_pallet_first', quantity: 13, bulkPack: 6, bins: bins(bin('a', 1), bin('b', 2)), stock: [row('a', 4), row('b', 14)] });
    expect(r.takes.map((t) => [t.binId, t.quantity])).toEqual([['b', 12], ['a', 1]]);
  });
  it('puts the unassigned bin first when a person chooses the bin afterwards', () => {
    const r = planRemoval({ ...base, method: 'fefo', quantity: 3, systemFirst: true, bins: bins(bin('a', 1), bin('unassigned', null, { isSystem: true })), stock: [row('a', 5, { expiresOn: '2026-12-05' }), row('unassigned', 5)] });
    expect(r.takes[0]?.binId).toBe('unassigned');
  });
});

describe('a buyer who wants a long shelf life', () => {
  it('works out the days from a share of the batch life, rounded up', () => {
    expect(daysNeededForShare('2026-01-01', '2026-04-11', 75)).toBe(75); // 100-day life
    expect(daysNeededForShare(null, '2026-04-11', 75)).toBeNull();
    expect(minDaysFor({ percent: 50, days: 30 }, { manufacturedOn: '2026-01-01', expiresOn: '2026-04-11' })).toBe(50);
    expect(minDaysFor({ percent: null, days: 30 }, { expiresOn: '2026-04-11' })).toBe(30);
    expect(minDaysFor({ percent: 50, days: null }, { expiresOn: '2026-04-11' })).toBeNull();
  });

  it('skips a batch with too little life on the day of delivery, and says what only those could have covered', () => {
    const r = planRemoval({
      ...base,
      method: 'fefo',
      quantity: 8,
      minDaysLeft: 60,
      deliveryOn: '2026-12-10',
      bins: bins(bin('a', 1), bin('b', 2)),
      stock: [row('a', 5, { expiresOn: '2027-01-15' }), row('b', 6, { expiresOn: '2027-06-01' })],
    });
    expect(r.takes).toEqual([expect.objectContaining({ binId: 'b', quantity: 6 })]);
    expect(r.short).toBe(2);
    expect(r.shortForShelfLife).toBe(2);
  });

  it('works out a share of each batch\'s own life', () => {
    const r = planRemoval({
      ...base,
      method: 'fefo',
      quantity: 10,
      shelfLife: { percent: 50, days: null },
      deliveryOn: '2026-12-01',
      bins: bins(bin('a', 1), bin('b', 2)),
      // a: made 1 Oct, expires 31 Jan (122 days): half is 61 days, and 61 days are left on 1 Dec. b: made 1 Nov, expires 20 Dec (49 days): half is 25, and 19 are left.
      stock: [row('a', 4, { manufacturedOn: '2026-10-01', expiresOn: '2027-01-31' }), row('b', 8, { manufacturedOn: '2026-11-01', expiresOn: '2026-12-20' })],
    });
    expect(r.takes.map((t) => t.binId)).toEqual(['a']);
    expect(r.short).toBe(6);
    expect(r.shortForShelfLife).toBe(6);
  });

  it('leaves undated stock to anyone', () => {
    const r = planRemoval({ ...base, method: 'fefo', quantity: 2, minDaysLeft: 365, bins: bins(bin('a', 1)), stock: [row('a', 5)] });
    expect(r.short).toBe(0);
  });
});

describe('one batch for the whole line', () => {
  const stock = [row('a', 4, { lotId: 'L1', expiresOn: '2027-01-01' }), row('b', 3, { lotId: 'L2', expiresOn: '2027-02-01' }), row('c', 9, { lotId: 'L3', expiresOn: '2027-03-01' })];
  it('takes from the first batch that covers all of it', () => {
    const r = planRemoval({ ...base, method: 'fefo', quantity: 8, oneLot: true, bins: bins(bin('a', 1), bin('b', 2), bin('c', 3)), stock });
    expect(r.takes).toEqual([expect.objectContaining({ binId: 'c', lotId: 'L3', quantity: 8 })]);
  });
  it('is short rather than mixing batches when none covers it', () => {
    const r = planRemoval({ ...base, method: 'fefo', quantity: 12, oneLot: true, bins: bins(bin('a', 1), bin('b', 2), bin('c', 3)), stock });
    expect(r.takes).toEqual([]);
    expect(r.short).toBe(12);
  });
});

describe('against a plain reference, on random stock', () => {
  // A deliberately naive implementation: sort, then walk. The engine must give the same quantities in the same order.
  const reference = (stock: RemovalStock[], quantity: number, today: string): [string, number][] => {
    const ok = stock.filter((s) => !s.unavailable && (s.expiresOn === null || s.expiresOn >= today) && s.onHand - s.allocated > 0);
    ok.sort((x, y) => {
      const ex = x.expiresOn ?? '9999-12-31';
      const ey = y.expiresOn ?? '9999-12-31';
      if (ex !== ey) return ex < ey ? -1 : 1;
      const rx = x.firstReceivedOn ?? '9999-12-31';
      const ry = y.firstReceivedOn ?? '9999-12-31';
      if (rx !== ry) return rx < ry ? -1 : 1;
      return x.binId.localeCompare(y.binId);
    });
    const out: [string, number][] = [];
    let need = quantity;
    for (const s of ok) {
      if (need <= 0) break;
      const t = Math.min(need, s.onHand - s.allocated);
      out.push([s.binId, t]);
      need -= t;
    }
    return out;
  };

  it('agrees on 2,000 random cases and never takes an expired batch', () => {
    let seed = 12345;
    const next = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const days = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString().slice(0, 10);
    for (let i = 0; i < 2000; i += 1) {
      const n = 1 + Math.floor(next() * 8);
      const list = Array.from({ length: n }, (_, k) => bin(`b${String(k).padStart(2, '0')}`, k));
      const stock: RemovalStock[] = list.map((b, k) => ({
        binId: b.id,
        lotId: `L${String(k)}`,
        onHand: 1 + Math.floor(next() * 9),
        allocated: Math.floor(next() * 3),
        unavailable: next() < 0.15,
        expiresOn: next() < 0.2 ? null : days(Math.floor(next() * 120) - 20),
        // One received day per bin, so ties are decided the same way by both.
        firstReceivedOn: days(-200 + k),
      }));
      const clean = stock.map((s) => ({ ...s, allocated: Math.min(s.allocated, s.onHand - 1) }));
      const quantity = 1 + Math.floor(next() * 25);
      const got = planRemoval({ method: 'fefo', quantity, stock: clean, bins: new Map(list.map((b) => [b.id, b])), sellableOnly: true, today: '2026-12-01' });
      expect(got.takes.map((t) => [t.binId, t.quantity])).toEqual(reference(clean, quantity, '2026-12-01'));
      for (const t of got.takes) {
        const s = clean.find((x) => x.binId === t.binId);
        expect(s?.expiresOn === null || (s?.expiresOn ?? '') >= '2026-12-01').toBe(true);
      }
    }
  });
});
