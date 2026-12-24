import { describe, expect, it } from 'vitest';
import { nextStepOf, stepsOf, type FlowFacts } from './voucher-flow';

const base: FlowFacts = { status: 'pending_approval', createdBy: 'u1', inWorkflow: false, me: 'u2', can: { approve: true, release: true } };

describe('the one next step', () => {
  it('another person with the right approves', () => {
    expect(nextStepOf(base)).toBe('approve');
  });
  it('the writer approves their own when the company allows it', () => {
    expect(nextStepOf({ ...base, me: 'u1', can: { approve: true, release: true, approveOwn: true } })).toBe('approve');
    expect(nextStepOf({ ...base, me: 'u1', can: { approve: false, release: true, approveOwn: true } })).toBe('wait_permission_to_approve');
  });
  it('the writer cannot approve their own', () => {
    expect(nextStepOf({ ...base, me: 'u1' })).toBe('wait_other_approver');
  });
  it('someone without the right waits', () => {
    expect(nextStepOf({ ...base, can: { approve: false, release: false } })).toBe('wait_permission_to_approve');
  });
  it('a workflow decides it in the inbox', () => {
    expect(nextStepOf({ ...base, inWorkflow: true })).toBe('wait_workflow');
  });
  it('an approved voucher is paid by someone allowed to release', () => {
    expect(nextStepOf({ ...base, status: 'approved' })).toBe('pay');
    expect(nextStepOf({ ...base, status: 'approved', can: { approve: true, release: false } })).toBe('wait_payer');
  });
  it('the ends have no next step to take', () => {
    expect(nextStepOf({ ...base, status: 'paid' })).toBe('paid');
    expect(nextStepOf({ ...base, status: 'reversed' })).toBe('reversed');
    expect(nextStepOf({ ...base, status: 'cancelled' })).toBe('cancelled');
  });
});

const when = { createdAt: '2026-12-15T07:00:00Z', approvedAt: null, paidAt: null, createdName: 'Wanjiru', approvedName: null, paidName: null };
const states = (status: Parameters<typeof stepsOf>[0]['status'], over: Partial<Parameters<typeof stepsOf>[0]> = {}) => stepsOf({ status, ...when, ...over }).map((s) => s.state);

describe('the three steps', () => {
  it('follow the voucher through', () => {
    expect(states('draft')).toEqual(['current', 'waiting', 'waiting']);
    expect(states('pending_approval')).toEqual(['done', 'current', 'waiting']);
    expect(states('approved', { approvedAt: '2026-12-16T08:00:00Z' })).toEqual(['done', 'done', 'current']);
    expect(states('paid', { approvedAt: '2026-12-16T08:00:00Z', paidAt: '2026-12-17T09:00:00Z' })).toEqual(['done', 'done', 'done']);
  });
  it('a cancelled one stops where it had got to', () => {
    expect(states('cancelled')).toEqual(['done', 'stopped', 'stopped']);
    expect(states('cancelled', { approvedAt: '2026-12-16T08:00:00Z' })).toEqual(['done', 'done', 'stopped']);
  });
  it('carries who and when', () => {
    expect(stepsOf({ status: 'pending_approval', ...when })[0]).toMatchObject({ by: 'Wanjiru', at: '2026-12-15T07:00:00Z' });
  });
});
