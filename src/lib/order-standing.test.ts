import { describe, expect, it } from 'vitest';
import { owedBackNote, returnStateOf } from './order-standing';

describe('whether an order has been returned', () => {
  it('is nothing until something has been credited as a return', () => {
    expect(returnStateOf(10, 0)).toBeNull();
    expect(returnStateOf(0, 0)).toBeNull();
  });

  it('is partly returned for some of the goods and returned for all of them', () => {
    expect(returnStateOf(10, 3)).toBe('partly_returned');
    expect(returnStateOf(10, 10)).toBe('returned');
    expect(returnStateOf(2.5, 2.5)).toBe('returned');
  });

  it('is exact with decimal quantities', () => {
    expect(returnStateOf(0.3, 0.1 + 0.2)).toBe('returned');
  });
});

describe('telling staff about money owed back after a credit', () => {
  it('says nothing when nothing is owed back', () => {
    expect(owedBackNote({ open: 0, wallet: 0, currency: 'KES' })).toBeNull();
  });

  it('says where to settle money that waits', () => {
    expect(owedBackNote({ open: 1200, wallet: 0, currency: 'KES' })).toBe(
      'KES 1,200.00 of this credit is money the customer already paid. Settle it under Credit note excess.',
    );
  });

  it('says when the policy put it in the wallet already, and can say both', () => {
    expect(owedBackNote({ open: 0, wallet: 500, currency: 'KES' })).toBe(
      "KES 500.00 of this credit was put in the customer's wallet.",
    );
    expect(owedBackNote({ open: 100, wallet: 500, currency: 'KES' })).toMatch(
      /wallet\. KES 100\.00 of this credit is money/,
    );
  });
});
