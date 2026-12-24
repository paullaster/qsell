import { describe, expect, it } from 'vitest';
import { refusalText, separationNoteText, separationState, type Separation } from './separation';

const sep = (over: Partial<Separation> = {}): Separation => ({ own: true, allowed: false, workflow: 'none', concern: 'purchasing', ...over });

describe('who may take a step on what they prepared', () => {
  it('offers the step to anyone but the person who prepared it, unless the company allows it', () => {
    expect(separationState(sep({ own: false }))).toBe('button');
    expect(separationState(sep())).toBe('blocked');
    expect(separationState(sep({ allowed: true }))).toBe('button');
  });

  it('lets a workflow decide: anyone may take the step, the first attempt asks the approvers, and while they decide it waits', () => {
    expect(separationState(sep({ workflow: 'covered' }))).toBe('button');
    expect(separationState(sep({ workflow: 'approved' }))).toBe('button');
    expect(separationState(sep({ workflow: 'waiting' }))).toBe('waiting');
    expect(separationState(sep({ workflow: 'waiting', own: false }))).toBe('waiting');
  });

  it('offers no step at all while the workflow holds the document and its inbox decides', () => {
    expect(separationState(sep({ workflow: 'held' }))).toBe('held');
    expect(separationState(sep({ workflow: 'held', own: false, allowed: true }))).toBe('held');
  });

  it('says in every refusal and note which setting and which workflow screen change it', () => {
    expect(refusalText('wrote this contract', 'approve', 'purchasing')).toBe('You wrote this contract, so another person must approve it. Turn that rule off under Settings, Purchases, Approval, or set up an approval workflow for it.');
    expect(refusalText('prepared this payment', 'approve', 'payments')).toContain('Settings, Payment Voucher');
    expect(separationNoteText('entered this charge', 'post', 'purchasing')).toBe('You entered this charge, so another person posts it. To post it yourself, turn that on under Settings, Purchases, Approval, or set up who posts it under Approval workflows.');
  });
});
