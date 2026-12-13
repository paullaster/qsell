import { describe, expect, it } from 'vitest';
import { binCodeOf, enqueue, isBin, isFinalRefusal, keyOf, markRejected, markSent, markTried, nextJob, overlay, pending, tidy } from './warehouse-outbox';

const entry = (taskId: string, time: string, key = `k-${taskId}`) => ({ clientKey: key, taskId, listId: 'L1', input: {}, deviceTime: time });
const job = (id: string, state = 'open') => ({ id, state, quantity: 5 });

describe('what the phone holds while it has no signal', () => {
  it('queues one confirmation for a job, and a second tap changes nothing', () => {
    const q = enqueue(enqueue([], entry('t1', '2026-12-13T10:00:00Z')), entry('t1', '2026-12-13T10:00:05Z', 'k-other'));
    expect(q).toHaveLength(1);
    expect(q[0]?.clientKey).toBe('k-t1');
  });
  it('sends in the order they were done by the phone clock, and then by key', () => {
    let q = enqueue([], entry('b', '2026-12-13T10:05:00Z'));
    q = enqueue(q, entry('a', '2026-12-13T10:01:00Z'));
    q = enqueue(q, entry('c', '2026-12-13T10:01:00Z', 'k-aa'));
    expect(pending(q).map((x) => x.taskId)).toEqual(['a', 'c', 'b']);
  });
  it('lets a refused job be tried again, and a sent one stay sent', () => {
    let q = enqueue([], entry('t1', '2026-12-13T10:00:00Z'));
    q = markRejected(markTried(q, 'k-t1'), 'k-t1', 'That job was already done by anna.');
    expect(q[0]).toMatchObject({ state: 'rejected', tries: 1, reason: 'That job was already done by anna.' });
    q = enqueue(q, entry('t1', '2026-12-13T10:09:00Z', 'k-new'));
    expect(q.map((x) => x.state)).toEqual(['rejected', 'pending']);
    q = markSent(q, 'k-new');
    expect(pending(q)).toEqual([]);
  });
  it('lets go of what was sent more than a day ago, and keeps everything else', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    let q = enqueue(enqueue([], entry('old', '2026-12-13T08:00:00Z')), entry('new', '2026-12-14T09:00:00Z'));
    q = enqueue(q, entry('wait', '2026-12-12T08:00:00Z'));
    q = markSent(markSent(q, 'k-old'), 'k-new');
    expect(tidy(q, now).map((x) => x.taskId)).toEqual(['new', 'wait']);
  });
  it('shows a job with a confirmation waiting as done, and goes on to the next', () => {
    const q = enqueue([], entry('t1', '2026-12-13T10:00:00Z'));
    const jobs = [job('t1'), job('t2'), job('t3', 'done')];
    expect(overlay(jobs, q).map((j) => j.local)).toEqual(['waiting', null, null]);
    expect(nextJob(jobs, q)?.id).toBe('t2');
    expect(nextJob([job('t1')], q)).toBeNull();
    expect(overlay([job('t1')], markRejected(q, 'k-t1', 'No'))[0]).toMatchObject({ local: 'refused', refusal: 'No' });
  });
  it('makes a key from the phone, the job and a counter', () => expect(keyOf('ab12', '0123456789abcdef', 3)).toBe('wh-ab12-01234567-3'));
});

describe('a bin scanned or typed', () => {
  it('reads a label and a typed code the same way', () => {
    expect(binCodeOf(' qsell:bin:B0000123 ')).toBe('B0000123');
    expect(binCodeOf('dry-03-b')).toBe('DRY-03-B');
  });
  it('matches the bin by its code or by its label, and never an empty scan', () => {
    const bin = { fullCode: 'DRY-03-B', labelCode: 'B0000123' };
    expect(isBin('qsell:bin:B0000123', bin)).toBe(true);
    expect(isBin('dry-03-b', bin)).toBe(true);
    expect(isBin('DRY-03-A', bin)).toBe(false);
    expect(isBin('   ', bin)).toBe(false);
  });
});

describe('what the server says', () => {
  it('treats a refusal with a reason as final and anything else as try again later', () => {
    expect(isFinalRefusal({ ok: false, code: 'ALREADY_DONE' })).toBe(true);
    expect(isFinalRefusal({ ok: false, code: 'STALE' })).toBe(false);
    expect(isFinalRefusal({ ok: false })).toBe(false);
    expect(isFinalRefusal({ ok: true })).toBe(false);
  });
});
