import { describe, expect, it } from 'vitest';
import { cents, cleanMpesaCode, MPESA_CODE, paymentProblem, type ReceivedPayment } from './till-mpesa';

const good: ReceivedPayment = { state: 'verified', consumed: false, confirmed: true, rightShortcode: true, rightAmount: true, rightProvider: true };

describe('M-Pesa codes at the till', () => {
  it('reads a code however it was typed', () => {
    expect(cleanMpesaCode(' qgh7 k2l9xt ')).toBe('QGH7K2L9XT');
    expect(cleanMpesaCode(undefined)).toBe('');
    expect(MPESA_CODE.test('QGH7K2L9XT')).toBe(true);
    expect(MPESA_CODE.test('QGH7K2L9X')).toBe(false);
    expect(MPESA_CODE.test('QGH7K2L9XT1')).toBe(false);
    expect(MPESA_CODE.test('QGH7-2L9XT')).toBe(false);
  });
  it('counts amounts to the cent', () => {
    expect(cents('250.0000')).toBe(25000);
    expect(cents(0.1 + 0.2)).toBe(30);
  });
});

describe('which received payment may stand for a tender', () => {
  it('accepts a confirmed payment to this till for this amount, whether it is verified or waiting in review', () => {
    expect(paymentProblem(good)).toBeNull();
    expect(paymentProblem({ ...good, state: 'review' })).toBeNull();
  });
  it('refuses a payment that was used, whatever else is right', () => {
    expect(paymentProblem({ ...good, consumed: true })).toMatch(/already used/);
    expect(paymentProblem({ ...good, state: 'consumed' })).toMatch(/already used/);
  });
  it('refuses another till, another provider or another amount', () => {
    expect(paymentProblem({ ...good, rightShortcode: false })).toMatch(/not made to this till/);
    expect(paymentProblem({ ...good, rightProvider: false })).toMatch(/not made to this till/);
    expect(paymentProblem({ ...good, rightAmount: false })).toMatch(/different amount/);
  });
  it('refuses a payment Safaricom has not confirmed yet, or did not confirm', () => {
    expect(paymentProblem({ ...good, state: 'claimed' })).toMatch(/still being confirmed/);
    expect(paymentProblem({ ...good, state: 'rejected' })).toMatch(/did not confirm/);
    expect(paymentProblem({ ...good, confirmed: false })).toMatch(/not confirmed the amount/);
  });
});
