import { describe, expect, it } from 'vitest';
import { proformaRefusal, proformaStateOf, type ProformaFacts } from './proforma';

const now = new Date('2026-12-10T09:00:00Z');
const facts = (over: Partial<ProformaFacts> = {}): ProformaFacts => ({ quoteStatus: 'sent', approvalStatus: 'not_required', orderId: null, settledBy: null, validUntil: new Date('2026-12-31T00:00:00Z'), ...over });

describe('where a proforma stands', () => {
  it('is open while the quote is still a quote and in date', () => {
    expect(proformaStateOf(facts(), now)).toBe('open');
    expect(proformaStateOf(facts({ validUntil: null }), now)).toBe('open');
  });
  it('is closed to printing as soon as the quote has become an order', () => {
    expect(proformaStateOf(facts({ quoteStatus: 'converted', orderId: 'ord_1' }), now)).toBe('order_placed');
    expect(proformaStateOf(facts({ quoteStatus: 'converting' }), now)).toBe('order_placed');
  });
  it('is settled once the order has a tax invoice, and that wins over the order', () => {
    expect(proformaStateOf(facts({ quoteStatus: 'converted', orderId: 'ord_1', settledBy: 'INV-000012' }), now)).toBe('settled');
  });
  it('lapses past its date and is withdrawn when the quote is cancelled or turned down', () => {
    expect(proformaStateOf(facts({ validUntil: new Date('2026-12-09T00:00:00Z') }), now)).toBe('lapsed');
    expect(proformaStateOf(facts({ quoteStatus: 'expired' }), now)).toBe('lapsed');
    expect(proformaStateOf(facts({ quoteStatus: 'cancelled' }), now)).toBe('withdrawn');
    expect(proformaStateOf(facts({ quoteStatus: 'rejected' }), now)).toBe('withdrawn');
  });
});

describe('when a proforma may be made, shown or printed', () => {
  it('for an approved, sent or accepted quote, and a draft that needs no approval', () => {
    for (const quoteStatus of ['draft', 'approved', 'sent', 'accepted']) expect(proformaRefusal(facts({ quoteStatus }), now)).toBeNull();
  });
  it('never once an order exists, and the words point to the tax invoice', () => {
    const text = proformaRefusal(facts({ quoteStatus: 'converted', orderId: 'ord_1' }), now, 'SO-000081');
    expect(text).toMatch(/order SO-000081/);
    expect(text).toMatch(/can no longer be printed or sent/);
  });
  it('names the invoice that settled it', () => {
    expect(proformaRefusal(facts({ orderId: 'o', settledBy: 'INV-000012' }), now)).toBe('This proforma invoice was settled by tax invoice INV-000012. Use the tax invoice.');
  });
  it('not while the quote waits for approval or has been refused', () => {
    expect(proformaRefusal(facts({ approvalStatus: 'pending' }), now)).toMatch(/approval/);
    expect(proformaRefusal(facts({ quoteStatus: 'pending_approval' }), now)).toMatch(/approval/);
    expect(proformaRefusal(facts({ approvalStatus: 'rejected' }), now)).toMatch(/approval/);
  });
  it('not for a lapsed or withdrawn quote', () => {
    expect(proformaRefusal(facts({ validUntil: new Date('2026-12-01T00:00:00Z') }), now)).toMatch(/valid-until/);
    expect(proformaRefusal(facts({ quoteStatus: 'cancelled' }), now)).toMatch(/cancelled or turned down/);
  });
});
