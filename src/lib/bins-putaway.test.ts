import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUTAWAY_RULES,
  checkPutawayRule,
  suggestPutaway,
  type PutawayBin,
  type PutawayProduct,
  type PutawayRequest,
  type PutawayRule,
} from './bins-putaway';

const bin = (id: string, over: Partial<PutawayBin> = {}): PutawayBin => ({
  id,
  fullCode: id.toUpperCase(),
  path: `Z/${id}`,
  pickSequence: null,
  ranking: 50,
  isSystem: false,
  role: 'storage',
  storageClass: 'ambient',
  mixing: 'any',
  allowsPutaway: true,
  blockInbound: false,
  capacityUnits: null,
  usedUnits: 0,
  contents: [],
  ...over,
});
const product = (over: Partial<PutawayProduct> = {}): PutawayProduct => ({
  id: 'p1',
  storageClass: null,
  velocity: null,
  tracksLots: false,
  ...over,
});
const request = (over: Partial<PutawayRequest> = {}): PutawayRequest => ({
  product: product(),
  lotId: null,
  quantity: 10,
  documentKind: 'purchase_receipt',
  pickFace: null,
  defaultBinId: null,
  preferredBinId: null,
  ...over,
});
const rule = (method: PutawayRule['method'], over: Partial<PutawayRule> = {}): PutawayRule => ({
  id: method,
  name: method,
  conditions: {},
  method,
  target: {},
  tieBreaks: ['ranking', 'pick_sequence'],
  constraints: { respectCapacity: true, respectClass: true, respectMixing: true },
  ...over,
});
const where = (r: ReturnType<typeof suggestPutaway>) =>
  r.parts.map((p) => `${p.fullCode}:${String(p.quantity)}`);
const has = (productId: string, quantity = 1, lotId: string | null = null) => ({
  productId,
  lotId,
  quantity,
});

describe('hard filters', () => {
  it('never offers the unassigned bin, a bin stock is not put away in, or a blocked bin', () => {
    const bins = [
      bin('sys', { isSystem: true }),
      bin('recv', { allowsPutaway: false }),
      bin('blk', { blockInbound: true }),
      bin('ok'),
    ];
    expect(where(suggestPutaway(request(), bins, [rule('empty_bin')]))).toEqual(['OK:10']);
  });

  it('keeps a product that needs a class out of bins of another class', () => {
    const bins = [bin('amb'), bin('cold', { storageClass: 'chilled' })];
    expect(
      where(
        suggestPutaway(request({ product: product({ storageClass: 'chilled' }) }), bins, [
          rule('empty_bin'),
        ]),
      ),
    ).toEqual(['COLD:10']);
    const open = rule('empty_bin', {
      constraints: { respectCapacity: true, respectClass: false, respectMixing: true },
    });
    expect(
      where(
        suggestPutaway(
          request({ product: product({ storageClass: 'chilled' }) }),
          [bin('amb')],
          [open],
        ),
      ),
    ).toEqual(['AMB:10']);
  });

  it('holds the mixing rule of the bin: one product, or one batch', () => {
    const bins = [
      bin('one', { mixing: 'one_product', contents: [has('other')] }),
      bin('lot', { mixing: 'one_lot', contents: [has('p1', 2, 'L1')] }),
      bin('free'),
    ];
    const r = suggestPutaway(request({ lotId: 'L2' }), bins, [
      rule('nearest_to_dock', { tieBreaks: ['code'] }),
    ]);
    expect(where(r)).toEqual(['FREE:10']);
    const same = suggestPutaway(
      request({ lotId: 'L1' }),
      bins.filter((b) => b.id === 'lot'),
      [rule('same_product_same_lot')],
    );
    expect(where(same)).toEqual(['LOT:10']);
  });

  it('leaves a bin that is full out, and a bin with a limit gets at most what it has room for', () => {
    const bins = [
      bin('full', { capacityUnits: 5, usedUnits: 5 }),
      bin('part', { capacityUnits: 8, usedUnits: 3 }),
    ];
    expect(
      where(
        suggestPutaway(request({ quantity: 4 }), bins, [
          rule('nearest_to_dock', { tieBreaks: ['code'] }),
        ]),
      ),
    ).toEqual(['PART:4']);
    const r = suggestPutaway(request({ quantity: 9 }), bins, [
      rule('nearest_to_dock', { tieBreaks: ['code'] }),
    ]);
    expect(where(r)).toEqual(['PART:5']);
    expect(r.unplaced).toBe(4);
  });
});

describe('the methods', () => {
  it('pick face: fills it up to its maximum and no further', () => {
    const face = bin('face', { capacityUnits: 100, usedUnits: 18 });
    const r = suggestPutaway(
      request({ quantity: 10, pickFace: { binId: 'face', max: 24, current: 18 } }),
      [face, bin('other')],
      [rule('pick_face')],
    );
    expect(where(r)).toEqual(['FACE:6']);
    expect(r.unplaced).toBe(4);
    expect(
      where(
        suggestPutaway(
          request({ pickFace: { binId: 'face', max: 24, current: 24 } }),
          [face],
          [rule('pick_face')],
        ),
      ),
    ).toEqual([]);
  });

  it('default bin: the product’s default, then its preferred, when they have room', () => {
    const bins = [bin('d'), bin('p'), bin('x')];
    expect(
      where(
        suggestPutaway(request({ defaultBinId: 'd', preferredBinId: 'p' }), bins, [
          rule('default_bin'),
        ]),
      ),
    ).toEqual(['D:10']);
    expect(
      where(
        suggestPutaway(
          request({ defaultBinId: 'd', preferredBinId: 'p' }),
          [bin('d', { blockInbound: true }), bin('p')],
          [rule('default_bin')],
        ),
      ),
    ).toEqual(['P:10']);
  });

  it('same product: puts it with its own kind first, best ranking first', () => {
    const bins = [
      bin('a', { ranking: 10, contents: [has('p1')] }),
      bin('b', { ranking: 90, contents: [has('p1')] }),
      bin('c', { contents: [has('other')] }),
    ];
    expect(where(suggestPutaway(request(), bins, [rule('same_product')]))).toEqual(['B:10']);
  });

  it('empty bin: only bins with nothing in them, in walking order after ranking', () => {
    const bins = [
      bin('late', { pickSequence: 9 }),
      bin('early', { pickSequence: 2 }),
      bin('used', { contents: [has('o')], pickSequence: 1 }),
    ];
    expect(where(suggestPutaway(request(), bins, [rule('empty_bin')]))).toEqual(['EARLY:10']);
  });

  it('nearest to dock: the earliest place in the walk with room', () => {
    const bins = [
      bin('far', { pickSequence: 50 }),
      bin('near', { pickSequence: 1, capacityUnits: 4, usedUnits: 0 }),
    ];
    expect(
      where(suggestPutaway(request({ quantity: 10 }), bins, [rule('nearest_to_dock')])),
    ).toEqual(['NEAR:4', 'FAR:6']);
  });

  it('best fit: the smallest bin that holds it all, else the roomiest in turn', () => {
    const bins = [
      bin('big', { capacityUnits: 100 }),
      bin('snug', { capacityUnits: 12 }),
      bin('tiny', { capacityUnits: 3 }),
    ];
    expect(
      where(suggestPutaway(request({ quantity: 10 }), bins, [rule('bulk_by_capacity')])),
    ).toEqual(['SNUG:10']);
    expect(
      where(suggestPutaway(request({ quantity: 120 }), bins, [rule('bulk_by_capacity')])),
    ).toEqual(['BIG:100', 'SNUG:12', 'TINY:3']);
  });

  it('fixed bin: only the bins named', () => {
    const r = rule('fixed_bin', { target: { binIds: ['b2'] } });
    expect(where(suggestPutaway(request(), [bin('b1'), bin('b2')], [r]))).toEqual(['B2:10']);
  });

  it('breaks a tie by the rule’s own order, and by code last so the answer is steady', () => {
    const bins = [
      bin('b', { ranking: 50, pickSequence: 1 }),
      bin('a', { ranking: 50, pickSequence: 1 }),
    ];
    expect(where(suggestPutaway(request(), bins, [rule('empty_bin')]))).toEqual(['A:10']);
    const full = [
      bin('x', { usedUnits: 9, contents: [has('p1')] }),
      bin('y', { usedUnits: 2, contents: [has('p1')] }),
    ];
    expect(
      where(
        suggestPutaway(request(), full, [rule('same_product', { tieBreaks: ['fullest_first'] })]),
      ),
    ).toEqual(['X:10']);
    expect(
      where(
        suggestPutaway(request(), full, [rule('same_product', { tieBreaks: ['emptiest_first'] })]),
      ),
    ).toEqual(['Y:10']);
  });
});

describe('rules in order', () => {
  it('uses the first rule that finds a bin, and says why', () => {
    const bins = [bin('face', { capacityUnits: 50, usedUnits: 10 }), bin('empty')];
    const r = suggestPutaway(
      request({ pickFace: { binId: 'face', max: 50, current: 10 } }),
      bins,
      DEFAULT_PUTAWAY_RULES.map((x, i) => ({ ...x, id: `r${String(i)}` })),
    );
    expect(where(r)).toEqual(['FACE:10']);
    expect(r.parts[0]?.why).toMatch(/pick face/);
    expect(r.trace).toHaveLength(1);
  });

  it('passes what a rule has no room for to the next rule', () => {
    const bins = [bin('face', { capacityUnits: 50, usedUnits: 40 }), bin('empty')];
    const r = suggestPutaway(request({ pickFace: { binId: 'face', max: 50, current: 40 } }), bins, [
      rule('pick_face'),
      rule('empty_bin'),
    ]);
    expect(where(r)).toEqual(['FACE:10']);
    const more = suggestPutaway(
      request({ quantity: 25, pickFace: { binId: 'face', max: 50, current: 40 } }),
      bins,
      [rule('pick_face'), rule('empty_bin')],
    );
    expect(where(more)).toEqual(['FACE:10', 'EMPTY:15']);
    expect(more.unplaced).toBe(0);
  });

  it('does not offer the same bin twice from two rules beyond its room', () => {
    const bins = [bin('only', { capacityUnits: 12 })];
    const r = suggestPutaway(request({ quantity: 20 }), bins, [
      rule('empty_bin'),
      rule('nearest_to_dock'),
    ]);
    expect(where(r)).toEqual(['ONLY:12']);
    expect(r.unplaced).toBe(8);
  });

  it('skips a rule that is for other products, other arrivals or other sales speeds, and notes it', () => {
    const rules = [
      rule('empty_bin', { id: 'cold', name: 'Cold only', conditions: { storageClass: 'chilled' } }),
      rule('empty_bin', { id: 'fast', name: 'Fast sellers', conditions: { velocity: ['A'] } }),
      rule('empty_bin', {
        id: 'returns',
        name: 'Returns',
        conditions: { documentKinds: ['customer_return'] },
      }),
      rule('empty_bin', { id: 'any', name: 'Anything' }),
    ];
    const r = suggestPutaway(request(), [bin('b')], rules);
    expect(r.trace.map((t) => [t.ruleId, t.applied])).toEqual([
      ['cold', false],
      ['fast', false],
      ['returns', false],
      ['any', true],
    ]);
    expect(r.trace[0]?.note).toMatch(/Skipped/);
    expect(
      where(
        suggestPutaway(request({ documentKind: 'customer_return' }), [bin('b')], rules.slice(2, 3)),
      ),
    ).toEqual(['B:10']);
  });

  it('can limit a rule to one part of the layout or one kind of bin', () => {
    const bins = [
      bin('a1', { path: 'A/01' }),
      bin('b1', { path: 'B/01' }),
      bin('cage', { path: 'C/01', role: 'floor_stack' }),
    ];
    expect(
      where(suggestPutaway(request(), bins, [rule('empty_bin', { target: { pathPrefix: 'B' } })])),
    ).toEqual(['B1:10']);
    expect(
      where(
        suggestPutaway(request(), bins, [rule('empty_bin', { target: { pathPrefix: 'A/0' } })]),
      ),
    ).toEqual([]);
    expect(
      where(
        suggestPutaway(request(), bins, [
          rule('empty_bin', { target: { roles: ['floor_stack'] } }),
        ]),
      ),
    ).toEqual(['CAGE:10']);
  });

  it('leaves what nothing can hold unplaced, and says no bin was found', () => {
    const r = suggestPutaway(
      request(),
      [bin('full', { capacityUnits: 1, usedUnits: 1 })],
      [rule('empty_bin')],
    );
    expect(r.parts).toEqual([]);
    expect(r.unplaced).toBe(10);
    expect(r.trace[0]?.note).toBe('No bin found.');
  });

  it('counts in thousandths without drift', () => {
    const bins = [bin('a', { capacityUnits: 0.1 }), bin('b', { capacityUnits: 0.2 })];
    const r = suggestPutaway(request({ quantity: 0.3 }), bins, [
      rule('nearest_to_dock', { tieBreaks: ['code'] }),
    ]);
    expect(where(r)).toEqual(['A:0.1', 'B:0.2']);
    expect(r.unplaced).toBe(0);
  });
});

describe('checkPutawayRule', () => {
  const good = {
    name: 'Cold goods',
    method: 'empty_bin',
    conditions: { storageClass: 'chilled' },
    target: { pathPrefix: 'COLD' },
  };
  const ok = (input: Parameters<typeof checkPutawayRule>[0]) => {
    const r = checkPutawayRule(input);
    if (!r.ok) throw new Error(r.error);
    return r.rule;
  };
  const why = (input: Parameters<typeof checkPutawayRule>[0]): string => {
    const r = checkPutawayRule(input);
    return r.ok ? '' : r.error;
  };

  it('keeps a rule with its defaults filled in', () => {
    expect(ok(good)).toEqual({
      name: 'Cold goods',
      method: 'empty_bin',
      sequence: 100,
      conditions: { storageClass: 'chilled' },
      target: { pathPrefix: 'COLD' },
      tieBreaks: ['ranking', 'pick_sequence'],
      respectCapacity: true,
      respectClass: true,
      respectMixing: true,
      constraintReason: null,
    });
  });

  it('refuses a missing name, an unknown method and an order that is not a number', () => {
    expect(why({ ...good, name: ' ' })).toMatch(/name/i);
    expect(why({ ...good, method: 'anywhere' })).toMatch(/how the rule picks/i);
    expect(why({ ...good, sequence: 0 })).toMatch(/1 to 9999/i);
    expect(why({ ...good, sequence: 'x' })).toMatch(/1 to 9999/i);
  });

  it('checks each condition and each target', () => {
    expect(why({ ...good, conditions: { storageClass: 'wet' } })).toMatch(/storage class/i);
    expect(why({ ...good, conditions: { velocity: ['D'] } })).toMatch(/A, B or C/i);
    expect(why({ ...good, conditions: { documentKinds: ['gift'] } })).toMatch(/kinds of arrival/i);
    expect(why({ ...good, conditions: { tracksLots: 'yes' } })).toMatch(/followed by batch/i);
    expect(why({ ...good, target: { pathPrefix: 'A b' } })).toMatch(/joined by a slash/i);
    expect(why({ ...good, target: { roles: ['attic'] } })).toMatch(/kinds of bin/i);
    expect(
      why({
        ...good,
        conditions: { productIds: Array.from({ length: 51 }, (_, i) => `p${String(i)}`) },
      }),
    ).toMatch(/up to 50 products/i);
  });

  it('wants a bin for a rule that names one, and ignores empty lists', () => {
    expect(why({ ...good, method: 'fixed_bin', target: {} })).toMatch(/at least one bin/i);
    expect(
      ok({ ...good, method: 'fixed_bin', target: { binIds: ['b1', 'b1'] } }).target.binIds,
    ).toEqual(['b1']);
    expect(ok({ ...good, conditions: { productIds: [], velocity: [] } }).conditions).toEqual({});
  });

  it('needs a reason, and keeps it, when a safeguard is switched off', () => {
    expect(why({ ...good, respectCapacity: false })).toMatch(/say why/i);
    expect(
      ok({ ...good, respectCapacity: false, constraintReason: ' Yard has no limit ' }),
    ).toMatchObject({ respectCapacity: false, constraintReason: 'Yard has no limit' });
    expect(why({ ...good, respectMixing: 'no' })).toMatch(/on or off/i);
    expect(ok({ ...good, constraintReason: 'ignored' }).constraintReason).toBeNull();
  });

  it('takes tie-breaks from the list only', () => {
    expect(ok({ ...good, tieBreaks: ['fullest_first', 'code'] }).tieBreaks).toEqual([
      'fullest_first',
      'code',
    ]);
    expect(why({ ...good, tieBreaks: ['luck'] })).toMatch(/tie/i);
  });
});
