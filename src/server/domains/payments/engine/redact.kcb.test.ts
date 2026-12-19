import { describe, expect, it } from 'vitest';
import { redactDeep } from './redact';

describe('what is kept of a KCB notification', () => {
  it('masks the payer\'s phone number wherever KCB puts it', () => {
    const out = redactDeep({ customerMobileNumber: '254711000111', customerName: 'Jane', transactionAmount: '10.00' });
    expect(out.customerMobileNumber).not.toContain('711000111');
    expect(out.transactionAmount).toBe('10.00');
  });
});
