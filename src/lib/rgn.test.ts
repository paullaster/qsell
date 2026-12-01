import { describe, expect, it } from 'vitest';
import { acceptedOf, batchProblem, checkRgnHeader, checkRgnLine, lotInputOf, mostAcceptable, receiptStatus, sameUnit } from './rgn';

describe('rgn rules', () => {
  it('needs a date and the vendor’s delivery note number', () => {
    expect(Object.keys(checkRgnHeader({ receivedDate: '', deliveryNoteNo: ' ', vehicle: '', notes: '' })).sort()).toEqual(['deliveryNoteNo', 'receivedDate']);
    expect(checkRgnHeader({ receivedDate: '2026-10-24', deliveryNoteNo: 'DN-778', vehicle: '', notes: '' })).toEqual({});
  });
  it('a refusal is part of what arrived and has a reason', () => {
    expect(checkRgnLine({ poLineId: 'a', delivered: '10', rejected: '', rejectReason: '' })).toEqual({});
    expect(checkRgnLine({ poLineId: 'a', delivered: '10', rejected: '11', rejectReason: 'damaged' }).rejected).toBeDefined();
    expect(checkRgnLine({ poLineId: 'a', delivered: '10', rejected: '2', rejectReason: '' }).rejectReason).toBeDefined();
    expect(checkRgnLine({ poLineId: 'a', delivered: 'ten', rejected: '', rejectReason: '' }).delivered).toBeDefined();
    expect(acceptedOf({ delivered: '10', rejected: '2.5' })).toBe(7.5);
  });
  it('a batch written on a line must make sense on its own', () => {
    const line = { poLineId: 'a', delivered: '10', rejected: '', rejectReason: '' };
    expect(checkRgnLine({ ...line, lotCode: 'K2411', expiresOn: '2027-03-12' })).toEqual({});
    expect(checkRgnLine({ ...line, lotCode: '', expiresOn: '2027-03-12' }).lotCode).toMatch(/batch number/i);
    expect(checkRgnLine({ ...line, lotCode: 'K2411', expiresOn: '2027-02-30' }).lotCode).toMatch(/not a date/i);
    expect(checkRgnLine({ ...line, lotCode: 'K2411', madeOn: '2027-05-01', expiresOn: '2027-04-01' }).lotCode).toMatch(/before the day/i);
    expect(checkRgnLine({ ...line, lotCode: '', madeOn: '', expiresOn: '', supplierLot: '' })).toEqual({});
  });
  it('a product followed by batch needs one on the note, and a product followed by date needs a date', () => {
    const none = { tracking: 'none' as const, shelfLifeDays: null };
    const lot = { tracking: 'lot' as const, shelfLifeDays: null };
    const dated = { tracking: 'lot_expiry' as const, shelfLifeDays: 30 };
    const empty = { lotCode: '', madeOn: '', expiresOn: '', supplierLot: '' };
    expect(batchProblem(empty, none)).toBeNull();
    expect(batchProblem(empty, lot)).toMatch(/batch number/i);
    expect(batchProblem({ ...empty, lotCode: 'A1' }, lot)).toBeNull();
    expect(batchProblem({ ...empty, lotCode: 'A1' }, dated)).toMatch(/expiry date/i);
    expect(batchProblem({ ...empty, lotCode: 'A1', madeOn: '2027-01-01' }, dated)).toBeNull();
    expect(batchProblem({ ...empty, lotCode: 'A1', expiresOn: '2027-06-01' }, dated)).toBeNull();
  });
  it('gives the ledger the batch as written, with empty parts left empty', () => {
    expect(lotInputOf({ lotCode: 'A1', madeOn: '', expiresOn: '2027-06-01', supplierLot: 'V-9' })).toEqual({ code: 'A1', manufacturedOn: '', expiresOn: '2027-06-01', supplierLot: 'V-9' });
    expect(lotInputOf({})).toEqual({ code: '', manufacturedOn: '', expiresOn: '', supplierLot: '' });
  });
  it('what may be accepted is what is still to come plus the tolerance', () => {
    expect(mostAcceptable(10, 4, 0, 0)).toBe(6);
    expect(mostAcceptable(10, 4, 2, 0)).toBe(4);
    expect(mostAcceptable(10, 10, 0, 5)).toBe(0.5);
    expect(mostAcceptable(10, 12, 0, 0)).toBe(0);
  });
  it('an order is received when every line is', () => {
    expect(receiptStatus([{ quantity: 4, received: 4, cancelled: 0 }, { quantity: 10, received: 10, cancelled: 0 }])).toBe('received');
    expect(receiptStatus([{ quantity: 4, received: 4, cancelled: 0 }, { quantity: 10, received: 3, cancelled: 0 }])).toBe('partially_received');
    expect(receiptStatus([{ quantity: 4, received: 0, cancelled: 0 }])).toBe('none');
    expect(receiptStatus([{ quantity: 4, received: 2, cancelled: 2 }])).toBe('received');
  });
  it('matches the unit by code, name or symbol, ignoring case', () => {
    expect(sameUnit('KG', { code: 'kg', name: 'Kilogram', symbol: 'kg' })).toBe(true);
    expect(sameUnit('Kilogram', { code: 'kg', name: 'Kilogram', symbol: null })).toBe(true);
    expect(sameUnit('box', { code: 'kg', name: 'Kilogram', symbol: 'kg' })).toBe(false);
  });
});
