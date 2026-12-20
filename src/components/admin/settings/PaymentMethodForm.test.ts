import { describe, expect, it } from 'vitest';
import { usesOf } from './PaymentMethodForm';

describe('what a payment method may be used for', () => {
  it('always takes customer payments; refunds, paying vendors and paying staff are each the company’s own choice', () => {
    expect(usesOf(false, false, false, [])).toEqual(['customer_receipt']);
    expect(usesOf(true, false, false, [])).toEqual(['customer_receipt', 'customer_refund']);
    expect(usesOf(false, true, false, [])).toEqual(['customer_receipt', 'vendor_payment']);
    expect(usesOf(false, false, true, [])).toEqual(['customer_receipt', 'staff_payment']);
    expect(usesOf(true, true, true, [])).toEqual(['customer_receipt', 'customer_refund', 'vendor_payment', 'staff_payment']);
  });
  it('lets vendors and staff be switched on and off independently', () => {
    const both = ['customer_receipt', 'vendor_payment', 'staff_payment'];
    expect(usesOf(false, true, false, both)).toEqual(['customer_receipt', 'vendor_payment']);
    expect(usesOf(false, false, true, both)).toEqual(['customer_receipt', 'staff_payment']);
    expect(usesOf(false, false, false, both)).toEqual(['customer_receipt']);
  });
  it('keeps any other use the method already had', () => {
    expect(usesOf(false, true, true, ['customer_receipt', 'vendor_receipt'])).toEqual(['customer_receipt', 'vendor_payment', 'staff_payment', 'vendor_receipt']);
  });
});
