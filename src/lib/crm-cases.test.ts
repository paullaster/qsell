import { describe, expect, it } from 'vitest';
import { CASE_MOVES, canMove, isLive, readCase, readCaseChange, readCaseFilter, readNote, type CaseStatus } from './crm-cases';

const ID = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';
const base = { customerId: ID, subject: 'Wrong flour delivered', typeId: ID };

describe('readCase', () => {
  it('takes a customer, a subject and a type, with the usual channel for staff', () => {
    expect(readCase(base)).toMatchObject({ ok: true, value: { subject: 'Wrong flour delivered', channel: 'staff', priorityId: null, queueId: null, orderId: null, takeIt: false } });
  });
  it('refuses what is missing or unreadable', () => {
    expect(readCase({ ...base, customerId: 'x' }).ok).toBe(false);
    expect(readCase({ ...base, subject: ' ' }).ok).toBe(false);
    expect(readCase({ ...base, typeId: '' }).ok).toBe(false);
    expect(readCase({ ...base, channel: 'pigeon' }).ok).toBe(false);
    expect(readCase({ ...base, contactId: 'x' }).ok).toBe(false);
  });
});

describe('moves between states', () => {
  it('lets a case be held, waited on, resolved, closed and opened again, and nothing else', () => {
    expect(canMove('new', 'open')).toBe(true);
    expect(canMove('open', 'closed')).toBe(false);
    expect(canMove('resolved', 'closed')).toBe(true);
    expect(canMove('closed', 'open')).toBe(true);
    expect(canMove('closed', 'resolved')).toBe(false);
    expect(canMove('on_hold', 'waiting_customer')).toBe(false);
  });
  it('never offers a case a move to its own state or back to new', () => {
    for (const [from, tos] of Object.entries(CASE_MOVES) as [CaseStatus, readonly CaseStatus[]][]) {
      expect(tos).not.toContain(from);
      expect(tos).not.toContain('new');
    }
  });
  it('counts only resolved and closed as not being worked', () => {
    expect(isLive('open')).toBe(true);
    expect(isLive('on_hold')).toBe(true);
    expect(isLive('resolved')).toBe(false);
    expect(isLive('closed')).toBe(false);
  });
});

describe('readCaseChange', () => {
  it('needs a reason to hold and a resolution to resolve', () => {
    expect(readCaseChange({ to: 'on_hold' }).ok).toBe(false);
    expect(readCaseChange({ to: 'on_hold', reason: 'Waiting for stock' }).ok).toBe(true);
    expect(readCaseChange({ to: 'resolved' }).ok).toBe(false);
    expect(readCaseChange({ to: 'resolved', resolutionCodeId: ID }).ok).toBe(true);
    expect(readCaseChange({ to: 'flying' }).ok).toBe(false);
  });
});

describe('readNote and readCaseFilter', () => {
  it('needs words and a known direction; a staff note has no channel', () => {
    expect(readNote({ direction: 'internal', body: 'Called the driver', channel: 'phone' })).toMatchObject({ ok: true, value: { channel: null } });
    expect(readNote({ direction: 'in', body: 'Still not here', channel: 'whatsapp' })).toMatchObject({ ok: true, value: { channel: 'whatsapp' } });
    expect(readNote({ direction: 'in', body: ' ' }).ok).toBe(false);
    expect(readNote({ direction: 'sideways', body: 'x' }).ok).toBe(false);
    expect(readNote({ direction: 'out', body: 'x', channel: 'fax' }).ok).toBe(false);
  });
  it('starts on cases still being worked and ignores what it cannot read', () => {
    expect(readCaseFilter({ status: 'weird', owner: 'x', typeId: 'q', sort: 'z' })).toEqual({ query: '', status: 'live', typeId: '', priorityId: '', queueId: '', owner: '', customerId: '', sla: '', sort: 'newest' });
    expect(readCaseFilter({ status: '' }).status).toBe('');
    expect(readCaseFilter({ status: 'on_hold' }).status).toBe('on_hold');
  });
});
