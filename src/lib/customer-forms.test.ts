import { describe, expect, it } from 'vitest';
import { accountTypeOf, blockOf, emptyCustomerForm, isAccountType, labelOfAccountType, newCustomerPayload } from './customer-forms';

const filled = (over: Partial<ReturnType<typeof emptyCustomerForm>> = {}) => ({ ...emptyCustomerForm(), accountType: 'cash' as const, name: '  Jane Doe ', ...over });

describe('customer forms', () => {
  it('reads stored values safely', () => {
    expect(accountTypeOf('credit')).toBe('credit');
    expect(accountTypeOf('weird')).toBe('cash');
    expect(blockOf('all')).toBe('all');
    expect(blockOf(null)).toBe('none');
    expect(isAccountType('cash')).toBe(true);
    expect(isAccountType('x')).toBe(false);
    expect(labelOfAccountType('credit')).toMatch(/Credit/);
  });

  it('needs a name and tidies what it is given', () => {
    expect(newCustomerPayload(emptyCustomerForm(), 'kra')).toEqual({ ok: false, error: 'Customer name is required.' });
    const r = newCustomerPayload(filled({ email: ' Jane@Example.COM ', phone: ' 0712 ', buyerKraPin: 'a123456789z' }), 'kra');
    expect(r).toMatchObject({ ok: true, payload: { name: 'Jane Doe', email: 'jane@example.com', phone: '0712', buyerKraPin: 'A123456789Z', creditLimit: 0, paymentTermDays: 0, profileId: null } });
  });

  it('takes a buyer’s tax number as it is written when the company names no authority', () => {
    expect(newCustomerPayload(filled({ buyerKraPin: '123456789' }), null)).toMatchObject({ ok: true });
    const r = newCustomerPayload(filled({ buyerKraPin: '12' }), null);
    expect(r.ok ? '' : r.error).toMatch(/tax number/);
  });

  it('refuses a bad email or KRA PIN with words', () => {
    const errorOf = (r: ReturnType<typeof newCustomerPayload>) => (r.ok ? '' : r.error);
    expect(errorOf(newCustomerPayload(filled({ email: 'nope' }), 'kra'))).toMatch(/email/i);
    expect(errorOf(newCustomerPayload(filled({ buyerKraPin: '12345' }), 'kra'))).toMatch(/KRA PIN/);
  });

  it('starts a customer made from the admin console as a credit (on account) customer', () => {
    expect(emptyCustomerForm().accountType).toBe('credit');
    expect(newCustomerPayload({ ...emptyCustomerForm(), name: 'Jane' }, 'kra')).toMatchObject({ ok: false });
    expect(newCustomerPayload({ ...emptyCustomerForm(), name: 'Jane', creditLimit: '1000', paymentTermDays: '30' }, 'kra')).toMatchObject({ ok: true, payload: { accountType: 'credit', creditLimit: 1000, paymentTermDays: 30 } });
  });

  it('keeps credit terms for credit customers only', () => {
    expect(newCustomerPayload(filled({ accountType: 'cash', creditLimit: '500', paymentTermDays: '30' }), 'kra')).toMatchObject({ ok: true, payload: { creditLimit: 0, paymentTermDays: 0 } });
    expect(newCustomerPayload(filled({ accountType: 'credit', creditLimit: '0' }), 'kra')).toMatchObject({ ok: false });
    expect(newCustomerPayload(filled({ accountType: 'credit', creditLimit: '500', paymentTermDays: '1.5' }), 'kra')).toMatchObject({ ok: false });
    expect(newCustomerPayload(filled({ accountType: 'credit', creditLimit: '500', paymentTermDays: '30' }), 'kra')).toMatchObject({ ok: true, payload: { creditLimit: 500, paymentTermDays: 30 } });
  });
});
