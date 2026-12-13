/**
 * What the warehouse phone keeps when it has no signal: the confirmations waiting to be sent, and what it knows of each list from
 * them. A confirmation carries the key it will be sent with, so sending it twice changes nothing. Allocation is always done on the
 * server before a list goes out: the phone only confirms what was already issued, and never invents a job. Pure: the clock, the key
 * and the answers are passed in. Design: docs/architecture/bins-and-putaway.md §14.4.
 */

export interface QueuedConfirm {
  clientKey: string;
  taskId: string;
  listId: string;
  input: { quantity?: number; toBinId?: string; overrideReason?: string; shortReason?: string };
  /** The phone's clock when it was done: kept beside the server's time and never used to order anything. */
  deviceTime: string;
  /** `pending`: to be sent. `sent`: the server took it. `rejected`: the server cannot take it, and said why. */
  state: 'pending' | 'sent' | 'rejected';
  reason: string | null;
  tries: number;
}

export const keyOf = (deviceId: string, taskId: string, n: number): string => `wh-${deviceId}-${taskId.slice(0, 8)}-${String(n)}`;

export function enqueue(queue: readonly QueuedConfirm[], entry: Omit<QueuedConfirm, 'state' | 'reason' | 'tries'>): QueuedConfirm[] {
  // One confirmation for a job: a second tap on the same job while the first waits changes nothing.
  if (queue.some((q) => q.taskId === entry.taskId && q.state !== 'rejected')) return [...queue];
  return [...queue, { ...entry, state: 'pending', reason: null, tries: 0 }];
}

export const pending = (queue: readonly QueuedConfirm[]): QueuedConfirm[] => queue.filter((q) => q.state === 'pending').sort((a, b) => (a.deviceTime === b.deviceTime ? a.clientKey.localeCompare(b.clientKey) : a.deviceTime.localeCompare(b.deviceTime)));

export const markSent = (queue: readonly QueuedConfirm[], key: string): QueuedConfirm[] => queue.map((q) => (q.clientKey === key ? { ...q, state: 'sent', reason: null } : q));
export const markRejected = (queue: readonly QueuedConfirm[], key: string, reason: string): QueuedConfirm[] => queue.map((q) => (q.clientKey === key ? { ...q, state: 'rejected', reason } : q));
export const markTried = (queue: readonly QueuedConfirm[], key: string): QueuedConfirm[] => queue.map((q) => (q.clientKey === key ? { ...q, tries: q.tries + 1 } : q));

/** Sent confirmations are only kept for the screen's own use (the list reads again from the server); a day later they are let go. */
export function tidy(queue: readonly QueuedConfirm[], now: Date): QueuedConfirm[] {
  const cutoff = now.getTime() - 24 * 3_600_000;
  return queue.filter((q) => q.state !== 'sent' || Date.parse(q.deviceTime) >= cutoff);
}

export interface JobFacts {
  id: string;
  state: string;
  quantity: number;
}

/** Each job as this phone sees it: a job with a confirmation waiting or sent counts as done, whatever the last copy of the list says. */
export function overlay<T extends JobFacts>(jobs: readonly T[], queue: readonly QueuedConfirm[]): (T & { local: 'waiting' | 'sent' | 'refused' | null; refusal: string | null })[] {
  return jobs.map((j) => {
    const q = queue.find((x) => x.taskId === j.id);
    if (q === undefined || j.state !== 'open') return { ...j, local: null, refusal: null };
    if (q.state === 'rejected') return { ...j, local: 'refused', refusal: q.reason };
    return { ...j, local: q.state === 'pending' ? 'waiting' : 'sent', refusal: null };
  });
}

/** The first job still to do, in the order of the list: not one that is closed or has a confirmation waiting. */
export function nextJob<T extends JobFacts>(jobs: readonly T[], queue: readonly QueuedConfirm[]): T | null {
  return overlay(jobs, queue).find((j) => j.state === 'open' && j.local === null) ?? null;
}

/** The code a person scanned or typed, reduced to what identifies a bin: a label's text (`qsell:bin:B0000123`) or a bin's own code. */
export function binCodeOf(scanned: string): string {
  const t = scanned.trim();
  const m = /^qsell:bin:(.+)$/i.exec(t);
  return (m?.[1] ?? t).trim().toUpperCase();
}

/** Whether what was scanned or typed names this bin, by its code or the code on its label. */
export function isBin(scanned: string, bin: { fullCode: string | null; labelCode: string | null }): boolean {
  const code = binCodeOf(scanned);
  if (code === '') return false;
  return code === (bin.fullCode ?? '').toUpperCase() || code === (bin.labelCode ?? '').toUpperCase();
}

/** A refusal from the server is final; a failure to reach it is not, and the confirmation waits for the next try. */
export const isFinalRefusal = (answer: { ok: boolean; code?: string }): boolean => !answer.ok && answer.code !== undefined && answer.code !== 'STALE';
