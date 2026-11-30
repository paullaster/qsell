import { describe, expect, it } from 'vitest';
import { canonicalDoc, creditRoom, creditRoomProblem, docLinesCents, flagWords, limitsProblem, parseOfflineDoc, sameSignature, waitProblem, type OfflineDoc } from './offline';

const id = (n: number) => `9f1c7e1e-3b0a-4a8e-8d6b-2b4f6f0a1c${String(n).padStart(2, '0')}`;
const sig = 'a'.repeat(64);
const base = { key: id(1), dayId: id(2), visitId: id(3), deviceRef: 'VAN-AB12-0007', deviceTime: '2026-11-26T08:30:00.000Z', signature: sig };
const sale = { kind: 'sale', sale: 'cash', lines: [{ productId: 'prod_a', quantity: 2, unitPrice: 100 }, { productId: 'prod_b', quantity: 1.5, unitPrice: 33.33 }], tenders: [{ methodId: id(9), amount: 300, reference: '' }], total: 249.995 };

describe('reading a document the phone sent', () => {
  it('reads a visit step with its position or reason', () => {
    expect(parseOfflineDoc({ ...base, body: { kind: 'arrive', position: { lat: -1.14650012, lng: 36.96 } } })).toMatchObject({ ok: true, doc: { body: { kind: 'arrive', position: { lat: -1.1465, lng: 36.96 } } } });
    expect(parseOfflineDoc({ ...base, body: { kind: 'arrive', position: null } })).toMatchObject({ ok: true });
    expect(parseOfflineDoc({ ...base, body: { kind: 'finish', outcome: 'no_sale', reason: ' shop is  stocked ' } })).toMatchObject({ ok: true, doc: { body: { reason: 'shop is stocked' } } });
    expect(parseOfflineDoc({ ...base, body: { kind: 'finish', outcome: 'sold', reason: 'ignored' } })).toMatchObject({ ok: true, doc: { body: { outcome: 'sold', reason: '' } } });
    expect(parseOfflineDoc({ ...base, body: { kind: 'skip', reason: 'flooded' } })).toMatchObject({ ok: true });
    expect(parseOfflineDoc({ ...base, body: { kind: 'closed_shop' } })).toMatchObject({ ok: true });
  });
  it('refuses a step that cannot be one', () => {
    expect(parseOfflineDoc({ ...base, body: { kind: 'arrive', position: { lat: 95, lng: 0 } } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { kind: 'finish', outcome: 'no_sale', reason: 'no' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { kind: 'finish', outcome: 'won' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { kind: 'skip', reason: '' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { kind: 'transfer' } })).toMatchObject({ ok: false, error: expect.stringContaining('not one the phone') as string });
  });
  it('reads a sale whose total is what its lines come to, and an order', () => {
    expect(docLinesCents(sale.lines)).toBe(25000);
    const ok = { ...sale, total: 250 };
    expect(parseOfflineDoc({ ...base, body: ok })).toMatchObject({ ok: true, doc: { body: { kind: 'sale', sale: 'cash', total: 250 } } });
    expect(parseOfflineDoc({ ...base, body: { kind: 'sale', sale: 'credit', lines: ok.lines, total: 250 } })).toMatchObject({ ok: true, doc: { body: { tenders: [] } } });
    expect(parseOfflineDoc({ ...base, body: { kind: 'order', lines: ok.lines, neededOn: '2026-12-02', total: 250 } })).toMatchObject({ ok: true });
  });
  it('refuses a sale or order that has been made inconsistent', () => {
    expect(parseOfflineDoc({ ...base, body: sale })).toMatchObject({ ok: false, error: expect.stringContaining('total') as string });
    expect(parseOfflineDoc({ ...base, body: { ...sale, total: 250, tenders: [] } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...sale, total: 250, lines: [] } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...sale, total: 250, lines: [sale.lines[0], sale.lines[0]] } })).toMatchObject({ ok: false, error: expect.stringContaining('twice') as string });
    expect(parseOfflineDoc({ ...base, body: { ...sale, total: 250, sale: 'barter' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { kind: 'order', lines: sale.lines, neededOn: '2026-02-30', total: 250 } })).toMatchObject({ ok: false, error: expect.stringContaining('not a date') as string });
  });
  it('refuses a document with no valid key, day, visit, reference, time or signature', () => {
    const body = { kind: 'closed_shop' };
    for (const bad of [{ key: 'x' }, { dayId: 'x' }, { visitId: '' }, { deviceRef: '' }, { deviceTime: 'yesterday' }, { signature: 'abc' }]) expect(parseOfflineDoc({ ...base, ...bad, body })).toMatchObject({ ok: false });
    expect(parseOfflineDoc(null)).toMatchObject({ ok: false });
  });
});

describe('signing', () => {
  const doc: OfflineDoc = { key: id(1), dayId: id(2), visitId: id(3), deviceRef: 'VAN-AB12-0007', deviceTime: '2026-11-26T08:30:00.000Z', body: { kind: 'sale', sale: 'cash', lines: [{ productId: 'prod_a', quantity: 2, unitPrice: 100 }], tenders: [{ methodId: id(9), amount: 200, reference: 'QK1' }], total: 200 } };
  it('is the same text for a number written two ways, and different when anything changes', () => {
    const same = { ...doc, body: { ...doc.body, lines: [{ productId: 'prod_a', quantity: 2.0, unitPrice: 100.0 }] } } as OfflineDoc;
    expect(canonicalDoc(same)).toBe(canonicalDoc(doc));
    expect(canonicalDoc({ ...doc, deviceRef: 'VAN-AB12-0008' })).not.toBe(canonicalDoc(doc));
    expect(canonicalDoc({ ...doc, body: { ...doc.body, total: 199 } } as OfflineDoc)).not.toBe(canonicalDoc(doc));
    expect(canonicalDoc({ ...doc, visitId: id(4) })).not.toBe(canonicalDoc(doc));
    expect(canonicalDoc({ ...doc, body: { kind: 'closed_shop' } })).toContain('closed_shop');
  });
  it('compares two signatures whole', () => {
    expect(sameSignature(sig, sig)).toBe(true);
    expect(sameSignature(sig, `${sig.slice(0, 63)}b`)).toBe(false);
    expect(sameSignature(sig, sig.slice(1))).toBe(false);
  });
});

describe('the limits', () => {
  it('checks what a company may set', () => {
    expect(limitsProblem({ maxCreditPerDay: 20_000, maxHours: 24 })).toBeNull();
    expect(limitsProblem({ maxCreditPerDay: 0, maxHours: 1 })).toBeNull();
    expect(limitsProblem({ maxCreditPerDay: -1, maxHours: 24 })).toContain('0 to 10,000,000');
    expect(limitsProblem({ maxCreditPerDay: 5, maxHours: 0 })).toContain('whole number of hours');
    expect(limitsProblem({ maxCreditPerDay: 5, maxHours: 169 })).toContain('1 to 168');
  });
  it('refuses a document that waited too long on the phone', () => {
    expect(waitProblem(23 * 3_600_000, 24)).toBeNull();
    expect(waitProblem(25 * 3_600_000, 24)).toContain('more than 24 hours');
  });
  it('keeps the day\'s credit given with no signal within its allowance', () => {
    expect(creditRoomProblem({ limit: 20000, soFar: 15000, total: 5000 })).toBeNull();
    expect(creditRoomProblem({ limit: 20000, soFar: 15000, total: 5000.01 })).toContain('most allowed is 20000');
    expect(creditRoom(20000, 15000)).toBe(5000);
    expect(creditRoom(20000, 25000)).toBe(0);
  });
  it('says what a flag means', () => {
    expect(flagWords('price_differs')).toContain('price');
    expect(flagWords('something_new')).toBe('something_new');
  });
});

describe('a payment and goods taken back', () => {
  const collect = { kind: 'collect', methodId: id(9), amount: 1500, reference: ' QWE123 ' };
  const giveBack = { kind: 'return', orderId: 'order_abc', lines: [{ productId: 'prod_a', quantity: 2 }], reasonCode: 'DAMAGED', reasonText: ' cracked  lid ', restock: false, refundMethodId: id(9), total: 200 };
  it('reads a payment and keeps its reference tidy', () => {
    expect(parseOfflineDoc({ ...base, body: collect })).toMatchObject({ ok: true, doc: { body: { kind: 'collect', amount: 1500, reference: 'QWE123' } } });
    expect(parseOfflineDoc({ ...base, body: { ...collect, amount: 0 } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...collect, amount: 10.005 } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...collect, methodId: 'cash' } })).toMatchObject({ ok: false });
  });
  it('reads a return and refuses one with no lines, a repeated product, no reason or no way of paying back', () => {
    expect(parseOfflineDoc({ ...base, body: giveBack })).toMatchObject({ ok: true, doc: { body: { kind: 'return', reasonText: 'cracked lid', restock: false, total: 200 } } });
    expect(parseOfflineDoc({ ...base, body: { ...giveBack, lines: [] } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...giveBack, lines: [giveBack.lines[0], giveBack.lines[0]] } })).toMatchObject({ ok: false, error: expect.stringContaining('twice') as string });
    expect(parseOfflineDoc({ ...base, body: { ...giveBack, reasonCode: '' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...giveBack, refundMethodId: 'x' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...giveBack, orderId: '' } })).toMatchObject({ ok: false });
    expect(parseOfflineDoc({ ...base, body: { ...giveBack, lines: [{ productId: 'prod_a', quantity: 0 }] } })).toMatchObject({ ok: false });
  });
  it('signs every field: a change to the amount, the order, the goods or the way of paying back is a different text', () => {
    const doc = (body: unknown) => canonicalDoc({ key: base.key, dayId: base.dayId, visitId: base.visitId, deviceRef: base.deviceRef, deviceTime: base.deviceTime, body: body as OfflineDoc['body'] });
    expect(doc(collect)).not.toBe(doc({ ...collect, amount: 1501 }));
    expect(doc(collect)).not.toBe(doc({ ...collect, reference: 'X' }));
    expect(doc(giveBack)).not.toBe(doc({ ...giveBack, orderId: 'order_abd' }));
    expect(doc(giveBack)).not.toBe(doc({ ...giveBack, restock: true }));
    expect(doc(giveBack)).not.toBe(doc({ ...giveBack, lines: [{ productId: 'prod_a', quantity: 3 }] }));
    expect(doc(giveBack)).not.toBe(doc({ ...giveBack, refundMethodId: id(8) }));
    expect(doc(giveBack)).toBe(doc({ ...giveBack, total: 200.0 }));
  });
  it('says what the new flags mean', () => {
    expect(flagWords('paid_more_than_owed')).toContain('extra');
    expect(flagWords('amount_differs')).toContain('phone showed');
  });
});
