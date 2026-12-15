/** Words for the vendor's Home screen: how soon something is due, and what has to be done about it. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "closes in 3 days", "closes today", "closed 2 days ago": how far a deadline (an ISO time) is from now. */
export function deadlineWords(deadline: string, now: string, verb: 'closes' | 'due' = 'closes'): string {
  const ms = Date.parse(deadline) - Date.parse(now);
  if (!Number.isFinite(ms)) return '';
  const past = verb === 'closes' ? 'closed' : 'was due';
  const unit = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
  if (ms < 0) {
    const days = Math.floor(-ms / DAY);
    return days === 0 ? `${past} today` : `${past} ${unit(days, 'day')} ago`;
  }
  if (ms < HOUR) return `${verb} within the hour`;
  if (ms < DAY) return `${verb} in ${unit(Math.floor(ms / HOUR), 'hour')}`;
  const days = Math.floor(ms / DAY);
  return `${verb} in ${unit(days, 'day')}`;
}

/** A deadline inside two days is urgent and drawn so. */
export const isUrgent = (deadline: string, now: string): boolean => {
  const ms = Date.parse(deadline) - Date.parse(now);
  return Number.isFinite(ms) && ms < 2 * DAY;
};

export interface HomeSummary {
  requests: { toAnswer: number; items: { id: string; number: string; title: string; deadline: string }[] };
  orders: { toConfirm: number; items: { id: string; number: string; total: string; currency: string; sentAt: string | null; expectedDate: string | null }[] };
  invoices: { needAction: number; inDraft: number };
  documents: { expiring: number; notAccepted: number; next: { name: string; expiresOn: string } | null };
  prequal: { toFinish: number; open: number };
  owed: { currency: string; amount: string; count: number; nextDue: string | null }[];
  lastPayment: { paidAt: string; amount: string; currency: string } | null;
}

/** Whether there is anything at all waiting for the vendor, for the line that says so calmly. */
export const somethingWaiting = (h: HomeSummary): boolean =>
  h.requests.toAnswer + h.orders.toConfirm + h.invoices.needAction + h.documents.expiring + h.documents.notAccepted + h.prequal.toFinish > 0;
