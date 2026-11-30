import { describe, expect, it } from 'vitest';
import type { OfflineDoc } from '@/lib/van-sales/offline';
import type { VanPack } from '@/server/domains/van-sales/offline';
import { afterSend, arriveProblem, collectFormProblem, creditLeft, deviceRefOf, didSomething, finishProblem, inOrder, localVisits, owedNow, pendingOf, returnFormProblem, returnLeft, returnLinesOf, returnTotal, sentWords, slipWords, stockLeft, type OutboxEntry } from './outbox';

const id = (n: number) => `9f1c7e1e-3b0a-4a8e-8d6b-2b4f6f0a1c${String(n).padStart(2, '0')}`;
const pack = { creditRoom: 1000, visits: [{ id: id(1), status: 'planned' }, { id: id(2), status: 'arrived' }, { id: id(3), status: 'planned' }], products: [{ id: 'prod_a', onVan: 10 }, { id: 'prod_b', onVan: 4 }] } as unknown as VanPack;
const entry = (n: number, visit: number, body: OfflineDoc['body'], over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  key: id(10 + n), dayId: id(99), state: 'pending', answer: null, reason: null, tries: 0, words: '',
  doc: { key: id(10 + n), dayId: id(99), visitId: id(visit), deviceRef: deviceRefOf('AB12', n), deviceTime: `2026-11-26T08:0${String(n)}:00.000Z`, body, signature: 'a'.repeat(64) },
  ...over,
});
const sale = (qty: number, kind: 'cash' | 'credit' = 'cash'): OfflineDoc['body'] => ({ kind: 'sale', sale: kind, lines: [{ productId: 'prod_a', quantity: qty, unitPrice: 100 }], tenders: [], total: qty * 100 });

describe('the reference given to the customer', () => {
  it('is the phone\'s name and a running number', () => {
    expect(deviceRefOf('AB12', 7)).toBe('VAN-AB12-0007');
    expect(deviceRefOf('AB12', 12345)).toBe('VAN-AB12-12345');
  });
});

describe('what is waiting, in the order it was written', () => {
  it('lists the pending ones, oldest first, ties broken by reference', () => {
    const a = entry(2, 1, { kind: 'closed_shop' });
    const b = entry(1, 1, { kind: 'closed_shop' }, { state: 'sent' });
    const c = entry(3, 1, { kind: 'closed_shop' });
    expect(pendingOf([a, b, c]).map((e) => e.doc.deviceRef)).toEqual(['VAN-AB12-0002', 'VAN-AB12-0003']);
    expect([c, a, b].sort(inOrder).map((e) => e.doc.deviceRef)).toEqual(['VAN-AB12-0001', 'VAN-AB12-0002', 'VAN-AB12-0003']);
    const same = { ...a, doc: { ...a.doc, deviceRef: 'VAN-AB12-0001', deviceTime: a.doc.deviceTime } };
    expect(inOrder(same, a)).toBeLessThan(0);
  });
});

describe('where each visit stands on the phone', () => {
  it('starts as the pack had it and follows what was written', () => {
    const v = localVisits(pack, [entry(1, 1, { kind: 'arrive', position: null }), entry(2, 1, sale(2)), entry(3, 1, { kind: 'finish', outcome: 'sold', reason: '' }), entry(4, 2, { kind: 'skip', reason: 'Flooded' })]);
    expect(v.get(id(1))).toMatchObject({ status: 'done', sales: 1, orders: 0 });
    expect(v.get(id(2))).toMatchObject({ status: 'skipped' });
    expect(v.get(id(3))).toMatchObject({ status: 'planned', sales: 0 });
    expect(localVisits(pack, []).get(id(2))?.status).toBe('arrived');
  });
  it('counts orders, applies things in the order they were written and ignores a visit that is not on the day', () => {
    const v = localVisits(pack, [entry(2, 3, { kind: 'order', lines: [{ productId: 'prod_a', quantity: 1, unitPrice: 100 }], neededOn: '', total: 100 }), entry(1, 3, { kind: 'arrive', position: null }), entry(5, 77, { kind: 'closed_shop' })]);
    expect(v.get(id(3))).toMatchObject({ status: 'arrived', orders: 1 });
    expect(v.size).toBe(3);
    expect(localVisits(pack, [entry(2, 3, { kind: 'closed_shop' }), entry(1, 3, { kind: 'arrive', position: null })]).get(id(3))?.status).toBe('closed_shop');
  });
});

describe('what is left on the van and in the day\'s credit room', () => {
  it('takes what was sold from the stock, and what was put on accounts from the room', () => {
    const left = stockLeft(pack, [entry(1, 1, sale(3)), entry(2, 1, sale(1.5))]);
    expect(left.get('prod_a')).toBe(5.5);
    expect(left.get('prod_b')).toBe(4);
    expect(creditLeft(pack, [entry(1, 1, sale(3, 'credit')), entry(2, 1, sale(2))])).toBe(700);
    expect(creditLeft(pack, [entry(1, 1, sale(30, 'credit'))])).toBe(0);
  });
});

describe('arriving and finishing', () => {
  const visits = localVisits(pack, []);
  const names = new Map([[id(1), 'Duka 1'], [id(2), 'Duka 2'], [id(3), 'Duka 3']]);
  it('one visit under way at a time, and one that is over stays over', () => {
    expect(arriveProblem(visits, names, id(1))).toBe('Finish the visit at Duka 2 first.');
    expect(arriveProblem(visits, names, id(2))).toBe('You are already there.');
    expect(arriveProblem(visits, names, 'x')).toContain('not on this day');
    const after = localVisits(pack, [entry(1, 2, { kind: 'finish', outcome: 'no_sale', reason: 'Has enough' })]);
    expect(arriveProblem(after, names, id(1))).toBeNull();
    expect(arriveProblem(after, names, id(2))).toBe('That visit is over.');
  });
  it('a visit with nothing sold or ordered needs its reason', () => {
    const v = localVisits(pack, []);
    expect(finishProblem(v.get(id(2)), '')).toContain('Say why nothing was sold');
    expect(finishProblem(v.get(id(2)), 'Has enough for the week')).toBeNull();
    expect(finishProblem(v.get(id(1)), 'whatever')).toContain('Arrive at the customer first');
    const sold = localVisits(pack, [entry(1, 2, sale(1))]);
    expect(finishProblem(sold.get(id(2)), '')).toBeNull();
  });
});

describe('what a send\'s answer means', () => {
  const e = entry(1, 1, sale(1));
  it('a document the server took in is sent, with its words', () => {
    const r = afterSend(e, { ok: true, status: 'accepted', result: 'ORD-1', flags: [] });
    expect(r).toMatchObject({ kind: 'sent', entry: { state: 'sent', answer: 'accepted', tries: 1 } });
    expect(sentWords(r.entry, 'ORD-1')).toBe('VAN-AB12-0001 was taken in: ORD-1.');
    expect(sentWords({ ...r.entry, answer: 'needs_review' }, null)).toContain('the office will look at a difference');
  });
  it('a document the server kept for a person is sent, with the reason', () => {
    const parked = afterSend(e, { ok: true, status: 'parked', reason: 'Insufficient inventory', flags: [] });
    expect(parked).toMatchObject({ kind: 'sent', entry: { answer: 'parked', reason: 'Insufficient inventory' } });
    expect(sentWords(parked.entry, null)).toContain('waiting for a person');
    const rejected = afterSend(e, { ok: true, status: 'rejected', reason: 'Changed', flags: [] });
    expect(sentWords(rejected.entry, null)).toBe('VAN-AB12-0001 could not be taken in: Changed');
  });
  it('a document with no answer stays and is tried again; one that can never be taken stays with its reason', () => {
    expect(afterSend(e, { thrown: true })).toMatchObject({ kind: 'keep', entry: { state: 'pending', tries: 1 } });
    expect(afterSend(e, { ok: false, error: 'Something went wrong.' })).toMatchObject({ kind: 'keep', entry: { state: 'pending', reason: 'Something went wrong.' } });
    expect(afterSend(e, { ok: false, error: 'Working with no signal is switched off, so this cannot be taken in.' })).toMatchObject({ kind: 'keep', entry: { state: 'attention' } });
    expect(afterSend(e, { ok: false, error: 'This is not from one of your days.' })).toMatchObject({ kind: 'keep', entry: { state: 'attention' } });
  });
});

const collect = (amount: number): OfflineDoc['body'] => ({ kind: 'collect', methodId: id(50), amount, reference: '' });
const giveBack = (orderId: string, qty: number, restock: boolean): OfflineDoc['body'] => ({ kind: 'return', orderId, lines: [{ productId: 'prod_a', quantity: qty }], reasonCode: 'DAMAGED', reasonText: '', restock, refundMethodId: id(51), total: qty * 100 });

describe('payments and goods taken back', () => {
  it('counts them on the visit, so a visit with only a payment is not a visit with nothing', () => {
    const v = localVisits(pack, [entry(1, 2, collect(100)), entry(2, 2, giveBack('o1', 1, true))]);
    expect(v.get(id(2))).toMatchObject({ collections: 1, returns: 1 });
    expect(didSomething(v.get(id(2)))).toBe(true);
    expect(didSomething(localVisits(pack, []).get(id(2)))).toBe(false);
    expect(finishProblem(v.get(id(2)), '')).toBeNull();
  });
  it('works out what the customer still owes from the pack, credit sales at the visit and payments taken', () => {
    const visit = { id: id(2), owed: 500 };
    expect(owedNow(visit, [])).toBe(500);
    expect(owedNow(visit, [entry(1, 2, sale(1, 'credit')), entry(2, 2, collect(250))])).toBe(350);
    expect(owedNow(visit, [entry(1, 2, collect(900))])).toBe(0);
    expect(owedNow(visit, [entry(1, 3, collect(100))])).toBe(500);
  });
  it('puts goods that can be sold again back on the van, and not the others', () => {
    expect(stockLeft(pack, [entry(1, 2, giveBack('o1', 2, true))]).get('prod_a')).toBe(12);
    expect(stockLeft(pack, [entry(1, 2, giveBack('o1', 2, false))]).get('prod_a')).toBe(10);
  });
  it('takes what returns already wrote off what can still be returned from a sale', () => {
    const sold = { orderId: 'o1', orderNumber: 'CS-1', lines: [{ productId: 'prod_a', description: 'A', unitPrice: 100, remaining: 5 }, { productId: 'prod_b', description: 'B', unitPrice: 50, remaining: 1 }] };
    expect(returnLeft(sold, []).map((l) => l.remaining)).toEqual([5, 1]);
    expect(returnLeft(sold, [entry(1, 2, giveBack('o1', 5, true))]).map((l) => l.productId)).toEqual(['prod_b']);
    expect(returnLeft(sold, [entry(1, 2, giveBack('o2', 5, true))])[0]?.remaining).toBe(5);
    expect(returnTotal([{ quantity: 2.5, unitPrice: 10 }, { quantity: 1, unitPrice: 0.5 }])).toBe(25.5);
  });
});

describe('what the payment and return forms accept', () => {
  const cash = { name: 'Cash', requiresReference: false };
  const mpesa = { name: 'M-Pesa', requiresReference: true };
  it('wants a sensible amount, a way of paying and a reference where one is asked for', () => {
    expect(collectFormProblem({ amountText: '', method: cash, reference: '' })).toContain('how much');
    expect(collectFormProblem({ amountText: '-5', method: cash, reference: '' })).toContain('how much');
    expect(collectFormProblem({ amountText: '10.505', method: cash, reference: '' })).toContain('two decimals');
    expect(collectFormProblem({ amountText: '100', method: undefined, reference: '' })).toContain('Choose how');
    expect(collectFormProblem({ amountText: '100', method: mpesa, reference: ' ' })).toContain('needs its reference');
    expect(collectFormProblem({ amountText: '100', method: mpesa, reference: 'QWE1' })).toBeNull();
    expect(collectFormProblem({ amountText: '100.5', method: cash, reference: '' })).toBeNull();
  });
  const left = [{ productId: 'prod_a', description: 'Crate', unitPrice: 100, remaining: 3 }, { productId: 'prod_b', description: 'Bottle', unitPrice: 20, remaining: 2 }];
  it('keeps the lines typed, finds one that is more than is left, and asks for a reason before anything is written', () => {
    const ok = returnLinesOf(left, { prod_a: '2', prod_b: '', prod_x: '4' });
    expect(ok.lines).toEqual([{ productId: 'prod_a', quantity: 2, unitPrice: 100 }]);
    expect(ok.over).toBeUndefined();
    expect(returnLinesOf(left, { prod_b: '3' }).over?.description).toBe('Bottle');
    const base = { lines: ok.lines, over: undefined, reasonCode: 'DAMAGED', comment: '', reasonNeedsComment: false, refundMethodId: 'm1' };
    expect(returnFormProblem({ ...base, lines: [] })).toBeNull();
    expect(returnFormProblem({ ...base, over: left[1] })).toContain('Only 2 of Bottle');
    expect(returnFormProblem({ ...base, reasonCode: '' })).toContain('why');
    expect(returnFormProblem({ ...base, reasonNeedsComment: true })).toContain('comment');
    expect(returnFormProblem({ ...base, refundMethodId: '' })).toContain('no way to pay');
    expect(returnFormProblem(base)).toBeNull();
  });
});

describe('what the rep tells the customer', () => {
  it('says what follows for each kind of document', () => {
    expect(slipWords('VAN-AB12-0003', 'sale', 1250)).toBe('Slip VAN-AB12-0003, KES 1,250.00. Give the customer this reference: the tax receipt follows.');
    expect(slipWords('VAN-AB12-0004', 'collect', 500)).toContain('the receipt follows');
    expect(slipWords('VAN-AB12-0005', 'return', 200)).toContain('the credit note follows');
  });
});
