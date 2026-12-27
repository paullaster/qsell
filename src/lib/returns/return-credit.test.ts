import { describe, expect, it } from 'vitest';
import { creditOutcomeMessage } from '@/lib/return-form';
import {
  DEFAULT_RETURN_CREDIT_TIMING,
  RETURN_CREDIT_CHOICES,
  isReturnCreditTiming,
} from './return-credit';

describe('when a return is credited', () => {
  it('defaults to once the goods are counted back in, and offers both rules', () => {
    expect(DEFAULT_RETURN_CREDIT_TIMING).toBe('when_goods_counted');
    expect(RETURN_CREDIT_CHOICES.map((c) => c.id)).toEqual(['when_goods_counted', 'on_acceptance']);
  });

  it('accepts only the two rules', () => {
    expect(isReturnCreditTiming('on_acceptance')).toBe(true);
    expect(isReturnCreditTiming('when_goods_counted')).toBe(true);
    expect(isReturnCreditTiming('whenever')).toBe(false);
    expect(isReturnCreditTiming(undefined)).toBe(false);
  });
});

describe('telling a person about the credit after a count', () => {
  it('says nothing when the count did not decide a credit', () => {
    expect(creditOutcomeMessage(null)).toBeNull();
  });

  it('names the credit note when one was issued', () => {
    expect(creditOutcomeMessage({ status: 'issued', creditNoteNo: 'CN-7', message: null })).toBe(
      'Credit note CN-7 issued for what came back.',
    );
  });

  it('passes on the wait for approval and the nothing-received note', () => {
    expect(
      creditOutcomeMessage({
        status: 'pending_approval',
        creditNoteNo: null,
        message: 'Sent for approval.',
      }),
    ).toBe('Sent for approval.');
    expect(
      creditOutcomeMessage({
        status: 'nothing_received',
        creditNoteNo: null,
        message: 'No goods came back, so nothing was credited.',
      }),
    ).toBe('No goods came back, so nothing was credited.');
  });

  it('says what went wrong and how to try again', () => {
    expect(
      creditOutcomeMessage({
        status: 'failed',
        creditNoteNo: null,
        message: 'That is more than was invoiced.',
      }),
    ).toMatch(/could not be issued: That is more than was invoiced\. Use Credit this return/);
  });
});
