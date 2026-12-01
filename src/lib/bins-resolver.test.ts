import { describe, expect, it } from 'vitest';
import {
  addsUpTo,
  chooseReceiptBin,
  planIssue,
  type ResolverBin,
  type StockInBin,
} from './bins-resolver';

const bin = (id: string, over: Partial<ResolverBin> = {}): ResolverBin => ({
  id,
  fullCode: id.toUpperCase(),
  pickSequence: null,
  isSystem: false,
  role: 'storage',
  blockInbound: false,
  blockOutbound: false,
  ...over,
});
const map = (...bins: ResolverBin[]) => new Map(bins.map((b) => [b.id, b]));
const stock = (binId: string, onHand: number, over: Partial<StockInBin> = {}): StockInBin => ({
  binId,
  lotId: null,
  onHand,
  allocated: 0,
  unavailable: false,
  expiresOn: null,
  ...over,
});

describe('chooseReceiptBin', () => {
  const system = bin('un', { isSystem: true });
  const recv = bin('rv', { role: 'receiving', pickSequence: 1 });
  const a = bin('a', { pickSequence: 2 });
  const b = bin('b', { pickSequence: 3 });
  const base = {
    type: 'receipt' as const,
    bins: [system, recv, a, b],
    defaultBinId: null,
    preferredBinId: null,
  };

  it('prefers the default bin, then the preferred bin, then the receiving bin, then the unassigned bin', () => {
    expect(chooseReceiptBin({ ...base, defaultBinId: 'b', preferredBinId: 'a' })?.binId).toBe('b');
    expect(chooseReceiptBin({ ...base, preferredBinId: 'a' })?.binId).toBe('a');
    expect(chooseReceiptBin(base)?.binId).toBe('rv');
    expect(chooseReceiptBin({ ...base, bins: [system, a] })?.binId).toBe('un');
  });

  it('gives the reason in words', () => {
    expect(chooseReceiptBin({ ...base, defaultBinId: 'a' })?.why).toBe(
      "A: the product's default bin",
    );
    expect(chooseReceiptBin({ ...base, bins: [system] })?.why).toMatch(/unassigned bin/);
  });

  it('sends a return from a customer to the returns bin first', () => {
    const returns = bin('rt', { role: 'returns', pickSequence: 9 });
    expect(
      chooseReceiptBin({
        ...base,
        type: 'sale_return',
        bins: [...base.bins, returns],
        defaultBinId: 'a',
      })?.binId,
    ).toBe('rt');
    expect(
      chooseReceiptBin({
        ...base,
        type: 'receipt',
        bins: [...base.bins, returns],
        defaultBinId: 'a',
      })?.binId,
    ).toBe('a');
  });

  it('never chooses a bin blocked for putting stock in', () => {
    const blocked = bin('a', { blockInbound: true });
    expect(chooseReceiptBin({ ...base, bins: [system, blocked], defaultBinId: 'a' })?.binId).toBe(
      'un',
    );
    expect(chooseReceiptBin({ ...base, bins: [blocked], defaultBinId: 'a' })).toBeNull();
  });
});

describe('planIssue', () => {
  const b1 = bin('b1', { pickSequence: 1 });
  const b2 = bin('b2', { pickSequence: 2 });
  const un = bin('un', { isSystem: true });
  const bins = map(b1, b2, un);
  const issue = (
    quantity: number,
    rows: StockInBin[],
    over: Partial<Parameters<typeof planIssue>[0]> = {},
  ) => planIssue({ quantity, stock: rows, bins, type: 'sale_issue', systemFirst: false, ...over });

  it('takes from the bin earliest in the walking order, then the next', () => {
    expect(issue(7, [stock('b2', 10), stock('b1', 4)])).toEqual({
      takes: [
        { binId: 'b1', lotId: null, quantity: 4 },
        { binId: 'b2', lotId: null, quantity: 3 },
      ],
      short: 0,
    });
  });

  it('takes the soonest expiry first, whatever the order of the bins', () => {
    const rows = [
      stock('b1', 5, { expiresOn: '2027-06-01', lotId: 'l2' }),
      stock('b2', 5, { expiresOn: '2027-01-15', lotId: 'l1' }),
      stock('un', 5),
    ];
    expect(issue(6, rows).takes).toEqual([
      { binId: 'b2', lotId: 'l1', quantity: 5 },
      { binId: 'b1', lotId: 'l2', quantity: 1 },
    ]);
  });

  it('says how much could not be found', () => {
    expect(issue(15, [stock('b1', 4), stock('b2', 5)])).toMatchObject({ short: 6 });
    expect(issue(1, [])).toEqual({ takes: [], short: 1 });
  });

  it('skips a bin blocked for taking stock out, and stock held for a pick', () => {
    const blocked = map(bin('b1', { pickSequence: 1, blockOutbound: true }), b2);
    expect(issue(3, [stock('b1', 5), stock('b2', 5)], { bins: blocked }).takes).toEqual([
      { binId: 'b2', lotId: null, quantity: 3 },
    ]);
    expect(issue(3, [stock('b1', 5, { allocated: 4 }), stock('b2', 1)]).takes).toEqual([
      { binId: 'b1', lotId: null, quantity: 1 },
      { binId: 'b2', lotId: null, quantity: 1 },
    ]);
  });

  it('does not sell or transfer stock that cannot be sold, but lets a write-off or a return to the supplier take it', () => {
    const rows = [stock('b1', 5, { unavailable: true }), stock('b2', 5)];
    expect(issue(6, rows)).toMatchObject({ short: 1 });
    expect(issue(6, rows, { type: 'transfer_out' })).toMatchObject({ short: 1 });
    expect(issue(6, rows, { type: 'write_off' })).toMatchObject({ short: 0 });
    expect(issue(6, rows, { type: 'purchase_return' }).takes[0]).toMatchObject({ binId: 'b1' });
  });

  it('starts with the unassigned bin when a person chooses the bin afterwards', () => {
    const rows = [stock('b1', 5), stock('un', 2)];
    expect(issue(3, rows, { systemFirst: true }).takes).toEqual([
      { binId: 'un', lotId: null, quantity: 2 },
      { binId: 'b1', lotId: null, quantity: 1 },
    ]);
    expect(issue(3, rows).takes[0]).toMatchObject({ binId: 'b1' });
  });

  it('counts in thousandths without drift', () => {
    expect(issue(0.3, [stock('b1', 0.1), stock('b2', 0.2)])).toEqual({
      takes: [
        { binId: 'b1', lotId: null, quantity: 0.1 },
        { binId: 'b2', lotId: null, quantity: 0.2 },
      ],
      short: 0,
    });
  });
});

describe('planIssue and expiry', () => {
  const b1 = bin('b1', { pickSequence: 1 });
  const b2 = bin('b2', { pickSequence: 2 });
  const bins = map(b1, b2);

  it('leaves stock past its date for a sale or a transfer, but not for a write-off', () => {
    const rows = [stock('b1', 5, { expiresOn: '2027-01-01' }), stock('b2', 5, { expiresOn: '2027-06-01' })];
    const sale = planIssue({ quantity: 6, stock: rows, bins, type: 'sale_issue', systemFirst: false, today: '2027-02-01' });
    expect(sale).toMatchObject({ short: 1, takes: [{ binId: 'b2', quantity: 5 }] });
    const writeOff = planIssue({ quantity: 6, stock: rows, bins, type: 'write_off', systemFirst: false, today: '2027-02-01' });
    expect(writeOff.short).toBe(0);
    expect(writeOff.takes[0]).toMatchObject({ binId: 'b1' });
  });

  it('still sells on the day of the date itself', () => {
    const rows = [stock('b1', 5, { expiresOn: '2027-02-01' })];
    expect(planIssue({ quantity: 5, stock: rows, bins, type: 'sale_issue', systemFirst: false, today: '2027-02-01' }).short).toBe(0);
  });
});

describe('addsUpTo', () => {
  it('compares a list with a movement, whichever way it points', () => {
    expect(addsUpTo(-5, [{ quantity: 2 }, { quantity: 3 }])).toBe(true);
    expect(addsUpTo(0.3, [{ quantity: 0.1 }, { quantity: 0.2 }])).toBe(true);
    expect(addsUpTo(5, [{ quantity: 4 }])).toBe(false);
  });
});
