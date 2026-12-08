import { describe, expect, it } from 'vitest';
import { MAX_TILL_PROMPTS, tillPromptFailure, tillPromptProblem, tillPromptState, type TillPromptFacts } from './till-prompt';

const ok: TillPromptFacts = { methodKind: 'mobile_money', amount: 500, total: 1000, alreadyPrompted: 0, phone: '254712345678', promptsSent: 0, lastAttempt: null, paid: false };

describe('till prompt rules', () => {
  it('allows a prompt for part of the sale or all of it', () => {
    expect(tillPromptProblem(ok)).toBeNull();
    expect(tillPromptProblem({ ...ok, amount: 1000 })).toBeNull();
  });
  it('refuses more than is still to pay, counting prompts already paid', () => {
    expect(tillPromptProblem({ ...ok, amount: 1000.01 })).toMatch(/still to pay/);
    expect(tillPromptProblem({ ...ok, amount: 600, alreadyPrompted: 500 })).toMatch(/still to pay/);
    expect(tillPromptProblem({ ...ok, amount: 500, alreadyPrompted: 500 })).toBeNull();
  });
  it('refuses a bad amount, a bad number, another kind of method and a paid sale', () => {
    expect(tillPromptProblem({ ...ok, amount: 0 })).toMatch(/more than nothing/);
    expect(tillPromptProblem({ ...ok, amount: 10.005 })).toMatch(/two decimals/);
    expect(tillPromptProblem({ ...ok, phone: null })).toMatch(/number the customer/);
    expect(tillPromptProblem({ ...ok, methodKind: 'card' })).toMatch(/M-Pesa/);
    expect(tillPromptProblem({ ...ok, paid: true })).toMatch(/already paid/);
  });
  it('stops after the most prompts for one sale', () => {
    expect(tillPromptProblem({ ...ok, promptsSent: MAX_TILL_PROMPTS })).toMatch(/another way/);
  });
  it('makes the cashier wait while the last prompt is out, then allows another', () => {
    expect(tillPromptProblem({ ...ok, promptsSent: 1, lastAttempt: { status: 'pending', ageSeconds: 10 } })).toMatch(/just sent/);
    expect(tillPromptProblem({ ...ok, promptsSent: 1, lastAttempt: { status: 'pending', ageSeconds: 200 } })).toBeNull();
    expect(tillPromptProblem({ ...ok, promptsSent: 1, lastAttempt: { status: 'failed', ageSeconds: 5 } })).toBeNull();
  });
  it('reads where a prompt stands', () => {
    expect(tillPromptState('pending')).toBe('waiting');
    expect(tillPromptState('successful')).toBe('paid');
    expect(['failed', 'cancelled', 'expired'].map(tillPromptState)).toEqual(['failed', 'failed', 'failed']);
  });
  it('says why a prompt failed, in words', () => {
    expect(tillPromptFailure('cancelled', null)).toMatch(/cancelled/);
    expect(tillPromptFailure('failed', null)).toMatch(/did not go through/);
    expect(tillPromptFailure('weird', 'Insufficient funds')).toBe('Insufficient funds');
    expect(tillPromptFailure('weird', null)).toBe('The payment did not go through.');
  });
});
