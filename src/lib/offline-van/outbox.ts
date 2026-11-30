/**
 * The rep's phone, with no signal (docs/architecture/van-sales.md §9), apart from the browser: what a document waiting to be sent is, the reference the
 * customer is given, and what the phone itself knows of the day from the pack it was given and the documents it has written since. Pure: the clock, the
 * counter and the answer are passed in.
 */
import type { OfflineKind, SignedOfflineDoc } from '@/lib/van-sales/offline';
import type { IngestResult, PackReturnable, PackVisit, VanPack } from '@/server/domains/van-sales/offline';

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
  /** Payments taken and goods taken back at this visit: either also means the visit did something. */
  collections: number;
  returns: number;
}

const startOf = (status: string): LocalStatus => (status === 'arrived' ? 'arrived' : 'planned');

/** Where each visit stands on the phone: as the pack had it, then each document written since applied in order. */
export function localVisits(pack: Pick<VanPack, 'visits'>, entries: readonly OutboxEntry[]): Map<string, LocalVisit> {
  const out = new Map<string, LocalVisit>(pack.visits.map((v) => [v.id, { id: v.id, status: startOf(v.status), sales: 0, orders: 0, collections: 0, returns: 0 }]));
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
      case 'collect': v.collections += 1; break;
      case 'return': v.returns += 1; break;
    }
  }
  return out;
}

/** What is left on the van of each product, from the pack less what the phone has sold since. */
export function stockLeft(pack: Pick<VanPack, 'products'>, entries: readonly OutboxEntry[]): Map<string, number> {
  const left = new Map<string, number>(pack.products.map((p) => [p.id, p.onVan]));
  const move = (productId: string, by: number) => left.set(productId, Math.round(((left.get(productId) ?? 0) + by) * 1000) / 1000);
  for (const e of entries) {
    const b = e.doc.body;
    // Goods taken back that can be sold again are on the van again; the rest are not counted back.
    if (b.kind === 'sale') for (const l of b.lines) move(l.productId, -l.quantity);
    else if (b.kind === 'return' && b.restock) for (const l of b.lines) move(l.productId, l.quantity);
  }
  return left;
}

const cents = (n: number): number => Math.round(n * 100);

/** What a customer still owes: what they owed in the pack, plus what was put on their account at this visit, less what they paid at it. */
export function owedNow(visit: Pick<PackVisit, 'id' | 'owed'>, entries: readonly OutboxEntry[]): number {
  let owed = cents(visit.owed);
  for (const e of entries) {
    if (e.doc.visitId !== visit.id) continue;
    const b = e.doc.body;
    if (b.kind === 'sale' && b.sale === 'credit') owed += cents(b.total);
    else if (b.kind === 'collect') owed -= cents(b.amount);
  }
  return Math.max(0, owed) / 100;
}

export interface ReturnLeft {
  productId: string;
  description: string;
  unitPrice: number;
  remaining: number;
}

/** What can still be taken back from a sale: what the pack said, less what returns already written on the phone took back from it. */
export function returnLeft(sale: PackReturnable, entries: readonly OutboxEntry[]): ReturnLeft[] {
  const taken = new Map<string, number>();
  for (const e of entries) {
    const b = e.doc.body;
    if (b.kind !== 'return' || b.orderId !== sale.orderId) continue;
    for (const l of b.lines) taken.set(l.productId, (taken.get(l.productId) ?? 0) + l.quantity);
  }
  return sale.lines
    .map((l) => ({ ...l, remaining: Math.round((l.remaining - (taken.get(l.productId) ?? 0)) * 1000) / 1000 }))
    .filter((l) => l.remaining > 0);
}

/** What the customer is paid back for goods at the prices of the sale they came from. */
export const returnTotal = (lines: readonly { quantity: number; unitPrice: number }[]): number => lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPrice * 100), 0) / 100;

/** What may still be put on accounts today, from the pack's room less what the phone has written since. */
export function creditLeft(pack: Pick<VanPack, 'creditRoom'>, entries: readonly OutboxEntry[]): number {
  const used = entries.reduce((n, e) => (e.doc.body.kind === 'sale' && e.doc.body.sale === 'credit' ? n + e.doc.body.total : n), 0);
  return Math.max(0, Math.round((pack.creditRoom - used) * 100) / 100);
}

/** Whether anything was done at the visit that makes it a visit that did something (a sale, an order, a payment or goods taken back). */
export const didSomething = (v: Pick<LocalVisit, 'sales' | 'orders' | 'collections' | 'returns'> | undefined): boolean => v !== undefined && v.sales + v.orders + v.collections + v.returns > 0;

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
  if (!didSomething(visit) && reason.trim().length < 3) return 'Say why nothing was sold, in a few words.';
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

/** Why a payment cannot be written down, or null: an amount with at most two decimals, a reference where the way of paying asks for one. */
export function collectFormProblem(f: { amountText: string; method: { name: string; requiresReference: boolean } | undefined; reference: string }): string | null {
  const amount = Number(f.amountText);
  if (f.amountText.trim() === '' || !Number.isFinite(amount) || amount <= 0) return 'Say how much the customer paid.';
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return 'An amount has at most two decimals.';
  if (f.method === undefined) return 'Choose how the customer paid.';
  if (f.method.requiresReference && f.reference.trim() === '') return `${f.method.name} needs its reference.`;
  return null;
}

/** The lines typed for a return that are more than zero, at the sale's prices, and the first that is more than is left to take back. */
export function returnLinesOf(left: readonly ReturnLeft[], counts: Readonly<Record<string, string>>): { lines: { productId: string; quantity: number; unitPrice: number }[]; over: ReturnLeft | undefined } {
  const lines = left.flatMap((l) => {
    const q = Number(counts[l.productId] ?? '');
    return Number.isFinite(q) && q > 0 ? [{ productId: l.productId, quantity: q, unitPrice: l.unitPrice }] : [];
  });
  return { lines, over: left.find((l) => lines.some((x) => x.productId === l.productId && x.quantity > l.remaining + 1e-9)) };
}

/** Why a return cannot be written down, or null. */
export function returnFormProblem(f: { lines: readonly unknown[]; over: ReturnLeft | undefined; reasonCode: string; comment: string; reasonNeedsComment: boolean; refundMethodId: string }): string | null {
  if (f.lines.length === 0) return null;
  if (f.over !== undefined) return `Only ${String(f.over.remaining)} of ${f.over.description} can still be taken back from this sale.`;
  if (f.reasonCode === '') return 'Say why the goods are being taken back.';
  if (f.reasonNeedsComment && f.comment.trim() === '') return 'This reason needs a few words of comment.';
  if (f.refundMethodId === '') return 'There is no way to pay the customer back from the van.';
  return null;
}

/** What the rep tells the customer once something is written down: the reference to quote, and what follows. */
export function slipWords(deviceRef: string, kind: OfflineKind, total: number): string {
  const amount = `KES ${total.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kind === 'collect') return `Payment ${deviceRef}, ${amount}. Give the customer this reference: the receipt follows.`;
  if (kind === 'return') return `Goods taken back ${deviceRef}, ${amount} paid back. Give the customer this reference: the credit note follows.`;
  return `Slip ${deviceRef}, ${amount}. Give the customer this reference: the tax receipt follows.`;
}
