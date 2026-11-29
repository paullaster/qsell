'use client';

import { syncVanDocAction } from '@/server/domains/van-sales/actions';
import { afterSend, inOrder, pendingOf, sentWords, type OutboxEntry } from './outbox';
import { outboxFor, outboxPut } from './store';

export interface SendReport {
  /** In words, one for each document the server answered. */
  lines: string[];
  /** Whether the sending stopped before the end (no signal, an error), leaving documents still to be sent. */
  stopped: boolean;
  left: number;
}

/**
 * Sends what is waiting for the day, in the order it was written, one at a time: a document that follows another must not get ahead of it. A document the
 * server answers is done with here (taken in, or kept for a person); one it cannot answer stops the sending to be tried again.
 */
export async function sendWaiting(dayId: string): Promise<SendReport> {
  const lines: string[] = [];
  let stopped = false;
  for (const entry of [...pendingOf(await outboxFor(dayId))].sort(inOrder)) {
    let answer: Parameters<typeof afterSend>[1];
    try {
      const res = await syncVanDocAction(entry.doc);
      answer = res.ok ? res.data : { ok: false, error: res.error };
    } catch {
      answer = { thrown: true };
    }
    const after = afterSend(entry, answer);
    await outboxPut(after.entry);
    if (after.kind === 'sent') {
      const result = 'ok' in answer && answer.ok && (answer.status === 'accepted' || answer.status === 'needs_review') ? answer.result : null;
      lines.push(sentWords(after.entry, result));
    } else {
      stopped = true;
      break;
    }
  }
  const left = (await outboxFor(dayId)).filter((e: OutboxEntry) => e.state === 'pending').length;
  return { lines, stopped, left };
}
