import { describe, expect, it } from 'vitest';
import { BIN_ROLES, MIXING_RULES, STORAGE_CLASSES } from './bins';
import {
  DEFAULT_PUTAWAY_RULES,
  DOCUMENT_KINDS,
  PUTAWAY_METHODS,
  TIE_BREAKS,
  suggestPutaway,
  type PutawayBin,
  type PutawayRequest,
  type PutawayRule,
  type TieBreak,
} from './bins-putaway';

/**
 * The put-away engine against a plain second version of the same rules, written from the design (section 10) with
 * whole-unit arithmetic and no shared helpers. Ten thousand random warehouses, rules and arrivals must give the
 * same bins, the same quantities and the same leftover, and every answer must keep the bins' limits.
 */

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pickOf = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
const whole = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

interface Want {
  bin: string;
  quantity: number;
  rule: string;
}

/** The reference: one rule at a time, one bin at a time. */
function reference(req: PutawayRequest, bins: readonly PutawayBin[], rules: readonly PutawayRule[]): { want: Want[]; left: number } {
  const given = new Map<string, number>();
  const want: Want[] = [];
  let left = req.quantity;

  const usedNow = (b: PutawayBin): number => b.usedUnits + (given.get(b.id) ?? 0);
  const contentsNow = (b: PutawayBin) => {
    const own = given.get(b.id) ?? 0;
    return own > 0 ? [...b.contents, { productId: req.product.id, lotId: req.lotId, quantity: own }] : [...b.contents];
  };
  const roomNow = (b: PutawayBin, capacityMatters: boolean): number =>
    !capacityMatters || b.capacityUnits === null ? Infinity : Math.max(0, b.capacityUnits - usedNow(b));

  const difference = (k: TieBreak, x: PutawayBin, y: PutawayBin): number => {
    if (k === 'ranking') return y.ranking - x.ranking;
    if (k === 'pick_sequence') return (x.pickSequence ?? Infinity) - (y.pickSequence ?? Infinity);
    if (k === 'fullest_first') return usedNow(y) - usedNow(x);
    if (k === 'emptiest_first') return usedNow(x) - usedNow(y);
    return x.fullCode.localeCompare(y.fullCode);
  };
  const compare = (keys: readonly TieBreak[], x: PutawayBin, y: PutawayBin): number => {
    for (const k of [...keys, 'code' as const]) {
      const d = difference(k, x, y);
      if (d !== 0 && !Number.isNaN(d)) return d;
    }
    return 0;
  };

  for (const rule of rules) {
    if (left <= 0) break;
    const c = rule.conditions;
    const p = req.product;
    if (c.productIds !== undefined && !c.productIds.includes(p.id)) continue;
    if (c.storageClass !== undefined && p.storageClass !== c.storageClass) continue;
    if (c.velocity !== undefined && (p.velocity === null || !c.velocity.includes(p.velocity))) continue;
    if (c.documentKinds !== undefined && !c.documentKinds.includes(req.documentKind)) continue;
    if (c.tracksLots !== undefined && c.tracksLots !== p.tracksLots) continue;

    const t = rule.target;
    const k = rule.constraints;
    const pool: { bin: PutawayBin; room: number }[] = [];
    for (const b of bins) {
      if (b.isSystem || !b.allowsPutaway || b.blockInbound) continue;
      if (t.pathPrefix !== undefined && !(b.path === t.pathPrefix || b.path.startsWith(`${t.pathPrefix}/`))) continue;
      if (t.roles !== undefined && !t.roles.includes(b.role)) continue;
      if (t.storageClass !== undefined && b.storageClass !== t.storageClass) continue;
      if (t.binIds !== undefined && !t.binIds.includes(b.id)) continue;
      if (k.respectClass && p.storageClass !== null && b.storageClass !== p.storageClass) continue;
      if (k.respectMixing) {
        const there = contentsNow(b).filter((x) => x.quantity > 0);
        if (b.mixing === 'one_product' && there.some((x) => x.productId !== p.id)) continue;
        if (b.mixing === 'one_lot' && there.some((x) => x.productId !== p.id || x.lotId !== req.lotId)) continue;
      }
      const room = roomNow(b, k.respectCapacity);
      if (room <= 0) continue;
      pool.push({ bin: b, room });
    }
    const sorted = (list: typeof pool, keys: readonly TieBreak[]) => [...list].sort((a, b) => compare(keys, a.bin, b.bin));
    const holdsIt = (b: PutawayBin, sameLot: boolean): boolean =>
      contentsNow(b).some((x) => x.productId === p.id && x.quantity > 0 && (!sameLot || x.lotId === req.lotId));

    let picks: { bin: PutawayBin; take: number }[] = [];
    const fill = (list: typeof pool) => {
      let need = left;
      for (const e of list) {
        if (need <= 0) break;
        const take = Math.min(need, e.room);
        picks.push({ bin: e.bin, take });
        need -= take;
      }
    };
    const m = rule.method;
    if (m === 'pick_face') {
      const face = req.pickFace;
      const hit = face === null ? undefined : pool.find((e) => e.bin.id === face.binId);
      if (face !== null && hit !== undefined) {
        const room = Math.min(hit.room, Math.max(0, face.max - face.current));
        if (room > 0) picks = [{ bin: hit.bin, take: Math.min(left, room) }];
      }
    } else if (m === 'default_bin') {
      const first = [req.defaultBinId, req.preferredBinId].map((id) => (id === null ? undefined : pool.find((e) => e.bin.id === id))).find((e) => e !== undefined);
      if (first !== undefined) picks = [{ bin: first.bin, take: Math.min(left, first.room) }];
    } else if (m === 'fixed_bin') {
      fill(sorted(pool.filter((e) => t.binIds?.includes(e.bin.id) === true), rule.tieBreaks));
    } else if (m === 'same_product_same_lot') {
      fill(sorted(pool.filter((e) => holdsIt(e.bin, true)), rule.tieBreaks));
    } else if (m === 'same_product') {
      fill(sorted(pool.filter((e) => holdsIt(e.bin, false)), rule.tieBreaks));
    } else if (m === 'empty_bin') {
      fill(sorted(pool.filter((e) => contentsNow(e.bin).every((x) => x.quantity <= 0)), rule.tieBreaks));
    } else if (m === 'nearest_to_dock') {
      fill(sorted(pool, ['pick_sequence', ...rule.tieBreaks]));
    } else {
      const ordered = sorted(pool, rule.tieBreaks);
      const fits = ordered.filter((e) => e.room >= left);
      if (fits.length > 0) {
        const least = Math.min(...fits.map((e) => e.room));
        const best = fits.find((e) => e.room === least);
        if (best !== undefined) picks = [{ bin: best.bin, take: left }];
      } else {
        fill([...ordered].sort((a, b) => b.room - a.room));
      }
    }
    for (const pk of picks) {
      if (pk.take <= 0) continue;
      want.push({ bin: pk.bin.id, quantity: pk.take, rule: rule.id });
      given.set(pk.bin.id, (given.get(pk.bin.id) ?? 0) + pk.take);
      left -= pk.take;
    }
  }
  return { want, left };
}

function warehouse(r: () => number, n: number): { bins: PutawayBin[]; products: string[] } {
  const products = ['p1', 'p2', 'p3'];
  const bins: PutawayBin[] = [];
  for (let i = 0; i < n; i += 1) {
    const mixing = pickOf(r, MIXING_RULES);
    const contents = r() < 0.5 ? [] : [{ productId: pickOf(r, products), lotId: r() < 0.5 ? null : pickOf(r, ['l1', 'l2']), quantity: whole(r, 0, 30) }];
    const used = contents.reduce((a, c) => a + c.quantity, 0);
    bins.push({
      id: `b${String(i).padStart(2, '0')}`,
      fullCode: `Z-${String(i).padStart(2, '0')}`,
      path: `${pickOf(r, ['Z/A', 'Z/B', 'Y'])}/b${String(i).padStart(2, '0')}`,
      pickSequence: r() < 0.2 ? null : whole(r, 1, 6),
      ranking: pickOf(r, [10, 50, 50, 90]),
      isSystem: r() < 0.05,
      role: pickOf(r, BIN_ROLES),
      storageClass: pickOf(r, STORAGE_CLASSES),
      mixing,
      allowsPutaway: r() > 0.1,
      blockInbound: r() < 0.1,
      capacityUnits: r() < 0.25 ? null : used + whole(r, 0, 40),
      usedUnits: used,
      contents,
    });
  }
  return { bins, products };
}

function randomRule(r: () => number, i: number, bins: readonly PutawayBin[]): PutawayRule {
  const many = <T>(list: readonly T[]): T[] => list.filter(() => r() < 0.5);
  const keys = (): TieBreak[] => TIE_BREAKS.filter(() => r() < 0.4);
  const conditions: PutawayRule['conditions'] = {};
  if (r() < 0.15) conditions.productIds = many(['p1', 'p2', 'p3']);
  if (r() < 0.15) conditions.storageClass = pickOf(r, STORAGE_CLASSES);
  if (r() < 0.2) conditions.velocity = many(['A', 'B', 'C'] as const);
  if (r() < 0.2) conditions.documentKinds = many(DOCUMENT_KINDS);
  if (r() < 0.2) conditions.tracksLots = r() < 0.5;
  const target: PutawayRule['target'] = {};
  if (r() < 0.2) target.pathPrefix = pickOf(r, ['Z', 'Z/A', 'Y']);
  if (r() < 0.2) target.roles = many(BIN_ROLES);
  if (r() < 0.1) target.storageClass = pickOf(r, STORAGE_CLASSES);
  if (r() < 0.3) target.binIds = bins.filter(() => r() < 0.4).map((b) => b.id);
  return {
    id: `r${String(i)}`,
    name: `Rule ${String(i)}`,
    conditions,
    method: pickOf(r, PUTAWAY_METHODS),
    target,
    tieBreaks: keys(),
    constraints: { respectCapacity: r() < 0.85, respectClass: r() < 0.6, respectMixing: r() < 0.8 },
  };
}

describe('put-away against a plain reference', () => {
  it('gives the same bins, quantities and leftover on 10,000 random cases', () => {
    const r = seeded(20261213);
    let placed = 0;
    let partial = 0;
    for (let n = 0; n < 10_000; n += 1) {
      const { bins, products } = warehouse(r, whole(r, 1, 12));
      const rules = Array.from({ length: whole(r, 1, 5) }, (_, i) => randomRule(r, i, bins));
      const face = r() < 0.5 ? null : pickOf(r, bins);
      const req: PutawayRequest = {
        product: { id: pickOf(r, products), storageClass: r() < 0.5 ? null : pickOf(r, STORAGE_CLASSES), velocity: r() < 0.3 ? null : pickOf(r, ['A', 'B', 'C'] as const), tracksLots: r() < 0.5 },
        lotId: r() < 0.5 ? null : pickOf(r, ['l1', 'l2']),
        quantity: whole(r, 1, 60),
        documentKind: pickOf(r, DOCUMENT_KINDS),
        pickFace: face === null ? null : { binId: face.id, max: face.usedUnits + whole(r, 0, 30), current: face.usedUnits },
        defaultBinId: r() < 0.4 ? null : pickOf(r, bins).id,
        preferredBinId: r() < 0.3 ? null : pickOf(r, bins).id,
      };
      const got = suggestPutaway(req, bins, rules);
      const expected = reference(req, bins, rules);
      const seen = got.parts.map((p) => ({ bin: p.binId, quantity: p.quantity, rule: p.ruleId }));
      expect(seen, `case ${String(n)}`).toEqual(expected.want);
      expect(got.unplaced, `case ${String(n)}`).toBe(expected.left);
      expect(got.parts.reduce((a, p) => a + p.quantity, 0) + got.unplaced, `case ${String(n)}`).toBe(req.quantity);
      for (const p of got.parts) {
        const b = bins.find((x) => x.id === p.binId);
        expect(b?.isSystem === true || b?.blockInbound === true || b?.allowsPutaway === false, `case ${String(n)} used a closed bin`).toBe(false);
      }
      if (got.parts.length > 0) placed += 1;
      if (got.parts.length > 1) partial += 1;
    }
    // The cases must exercise the engine, not all be refused.
    expect(placed).toBeGreaterThan(3000);
    expect(partial).toBeGreaterThan(300);
  });

  it('answers in under 100 ms at the 95th percentile with 20,000 bins and the starting rules', () => {
    const r = seeded(7);
    const bins: PutawayBin[] = Array.from({ length: 20_000 }, (_, i) => ({
      id: `b${String(i)}`,
      fullCode: `Z-${String(i).padStart(5, '0')}`,
      path: `Z/${String(i % 40)}/b${String(i)}`,
      pickSequence: i,
      ranking: 50,
      isSystem: false,
      role: 'storage',
      storageClass: 'ambient',
      mixing: 'any',
      allowsPutaway: true,
      blockInbound: false,
      capacityUnits: 100,
      usedUnits: whole(r, 0, 100),
      contents: [],
    }));
    const rules = DEFAULT_PUTAWAY_RULES.map((d, i) => ({ ...d, id: `d${String(i)}` }));
    const times: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      const req: PutawayRequest = { product: { id: 'p1', storageClass: null, velocity: null, tracksLots: false }, lotId: null, quantity: whole(r, 1, 300), documentKind: 'purchase_receipt', pickFace: null, defaultBinId: null, preferredBinId: null };
      const t0 = performance.now();
      suggestPutaway(req, bins, rules);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)] ?? Infinity).toBeLessThan(100);
  });
});
