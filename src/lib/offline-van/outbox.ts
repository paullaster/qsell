/**
 * The rep's phone, with no signal (docs/architecture/van-sales.md §9), apart from the browser: what a document waiting to be sent is, the reference the
 * customer is given, and what the phone itself knows of the day from the pack it was given and the documents it has written since. Pure: the clock, the
 * counter and the answer are passed in.
 */
import type { SignedOfflineDoc } from '@/lib/van-sales/offline';
import type { IngestResult, VanPack } from '@/server/domains/van-sales/offline';

/** What the phone keeps for each document: until it is sent, and afterwards so that the day looks the same to the rep until the pack is made again. */
export interface OutboxEntry {
  key: string;
  dayId: string;
  doc: SignedOfflineDoc;
  /** `pending`: to be sent. `sent`: the server answered. `attention`: the server cannot ever take it from this phone, and said why. */
  state: 'pending' | 'sent' | 'attention';
  /** What the server did with it, once it answered. */
  answer: 'accepted' | 'needs_review' | 'parked' | 'rejected' | null;
  reason: string | null;
  tries: number;
  /** In words, for the list of what was written: what it was and for whom. */
  words: string;
}

/** The reference given to the customer: this phone's short name and its own running number. */
export const deviceRefOf = (deviceId: string, counter: number): string => `VAN-${deviceId}-${String(counter).padStart(4, '0')}`;

/** What is waiting to be sent. */
export const pendingOf = (entries: readonly OutboxEntry[]): OutboxEntry[] => entries.filter((e) => e.state === 'pending');

/** In the order they were written (by the phone's clock, then by reference). */
export const inOrder = (a: OutboxEntry, b: OutboxEntry): number => {
  const byTime = a.doc.deviceTime.localeCompare(b.doc.deviceTime);
  return byTime === 0 ? a.doc.deviceRef.localeCompare(b.doc.deviceRef) : byTime;
};

export type LocalStatus = 'planned' | 'arrived' | 'done' | 'skipped' | 'closed_shop';

export interface LocalVisit {
  id: string;
  status: LocalStatus;
  /** Sales and orders written at this visit, so a visit with one is finished as done and one without needs its reason. */
  sales: number;
  orders: number;
}

const startOf = (status: string): LocalStatus => (status === 'arrived' ? 'arrived' : 'planned');

/** Where each visit stands on the phone: as the pack had it, then each document written since applied in order. */
export function localVisits(pack: Pick<VanPack, 'visits'>, entries: readonly OutboxEntry[]): Map<string, LocalVisit> {
  const out = new Map<string, LocalVisit>(pack.visits.map((v) => [v.id, { id: v.id, status: startOf(v.status), sales: 0, orders: 0 }]));
  for (const e of [...entries].sort(inOrder)) {
    const v = out.get(e.doc.visitId);
    if (v === undefined) continue;
    switch (e.doc.body.kind) {
      case 'arrive': v.status = 'arrived'; break;
      case 'finish': v.status = 'done'; break;
      case 'skip': v.status = 'skipped'; break;
      case 'closed_shop': v.status = 'closed_shop'; break;
      case 'sale': v.sales += 1; break;
      case 'order': v.orders += 1; break;
    }
  }
  return out;
}

/** What is left on the van of each product, from the pack less what the phone has sold since. */
export function stockLeft(pack: Pick<VanPack, 'products'>, entries: readonly OutboxEntry[]): Map<string, number> {
  const left = new Map<string, number>(pack.products.map((p) => [p.id, p.onVan]));
  for (const e of entries) {
    if (e.doc.body.kind !== 'sale') continue;
    for (const l of e.doc.body.lines) left.set(l.productId, Math.round(((left.get(l.productId) ?? 0) - l.quantity) * 1000) / 1000);
  }
  return left;
}

/** What may still be put on accounts today, from the pack's room less what the phone has written since. */
export function creditLeft(pack: Pick<VanPack, 'creditRoom'>, entries: readonly OutboxEntry[]): number {
  const used = entries.reduce((n, e) => (e.doc.body.kind === 'sale' && e.doc.body.sale === 'credit' ? n + e.doc.body.total : n), 0);
  return Math.max(0, Math.round((pack.creditRoom - used) * 100) / 100);
}

/** Why the rep cannot arrive at this customer now, or null: one visit is under way at a time, and a visit that is over stays over. */
export function arriveProblem(visits: ReadonlyMap<string, LocalVisit>, names: ReadonlyMap<string, string>, id: string): string | null {
  const here = visits.get(id);
  if (here === undefined) return 'That customer is not on this day.';
  if (here.status === 'arrived') return 'You are already there.';
  if (here.status !== 'planned') return 'That visit is over.';
  const other = [...visits.values()].find((v) => v.status === 'arrived');
  return other === undefined ? null : `Finish the visit at ${names.get(other.id) ?? 'the other customer'} first.`;
}

/** Why a visit cannot be finished as it is being, or null: a visit with nothing sold or ordered needs its reason. */
export function finishProblem(visit: LocalVisit | undefined, reason: string): string | null {
  if (visit?.status !== 'arrived') return 'Arrive at the customer first.';
  if (visit.sales + visit.orders === 0 && reason.trim().length < 3) return 'Say why nothing was sold, in a few words.';
  return null;
}

export type AfterSend = { kind: 'sent'; entry: OutboxEntry } | { kind: 'keep'; entry: OutboxEntry };

/**
 * What a send's answer means for the phone. A document the server took in, or kept whole for a person (parked, refused), is done with here: it is no
 * longer only on the phone, and the answer is shown. A document the server could not answer (no signal, an error) stays and is tried again; one it can
 * never take from this phone (switched off, not this person's day) stays with the reason.
 */
export function afterSend(entry: OutboxEntry, answer: IngestResult | { thrown: true }): AfterSend {
  if ('thrown' in answer) return { kind: 'keep', entry: { ...entry, tries: entry.tries + 1 } };
  if (!answer.ok) {
    const never = /switched off|not from one of your days|could not be read|no valid|not signed|not what the lines|not on this day/i.test(answer.error);
    return { kind: 'keep', entry: { ...entry, tries: entry.tries + 1, state: never ? 'attention' : 'pending', reason: answer.error } };
  }
  const reason = 'reason' in answer ? answer.reason : null;
  return { kind: 'sent', entry: { ...entry, state: 'sent', answer: answer.status === 'discarded' ? 'rejected' : answer.status, reason, tries: entry.tries + 1 } };
}

/** What to tell the rep after a document was sent, in words. */
export function sentWords(entry: OutboxEntry, result: string | null): string {
  if (entry.answer === 'accepted' || entry.answer === 'needs_review') return `${entry.doc.deviceRef} was taken in${result === null ? '' : `: ${result}`}${entry.answer === 'needs_review' ? ' (the office will look at a difference)' : ''}.`;
  if (entry.answer === 'parked') return `${entry.doc.deviceRef} is waiting for a person: ${entry.reason ?? ''}`;
  return `${entry.doc.deviceRef} could not be taken in: ${entry.reason ?? ''}`;
}
