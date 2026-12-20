/**
 * The life of an advance payment as a person reads it: written, approved, paid, then used against the vendor's invoices.
 * Pure: the screen gives it the document and the day, and draws what comes back.
 */

export type AdvanceStatus = 'draft' | 'pending_approval' | 'approved' | 'paid' | 'applied' | 'refunded' | 'written_off' | 'cancelled';

export interface AdvanceFacts {
  status: AdvanceStatus;
  /** Money, two decimals. */
  amount: string;
  /** Money set against invoices so far, two decimals. */
  used: string;
  dueDate: string | null;
  createdAt: string;
  approvedAt: string | null;
  paidAt: string | null;
}

export type StepState = 'done' | 'current' | 'waiting';
export interface Step {
  id: 'written' | 'approved' | 'paid' | 'used';
  label: string;
  state: StepState;
  /** The instant it happened, when it has. */
  at: string | null;
}

/** The statuses in which an advance has ended without being used up: it is shown as a note, not as a step still to come. */
export const ENDED: readonly AdvanceStatus[] = ['cancelled', 'refunded', 'written_off'];
export const isLive = (s: AdvanceStatus): boolean => s === 'draft' || s === 'pending_approval' || s === 'approved' || s === 'paid';

/** The index of the step a document in each status is at (steps before it are done). */
const RANK: Record<AdvanceStatus, number> = { draft: 0, pending_approval: 0, approved: 2, paid: 3, applied: 4, refunded: 3, written_off: 3, cancelled: 1 };

export function stepsOf(a: AdvanceFacts): Step[] {
  const reached = RANK[a.status];
  const state = (index: number): StepState => {
    if (index < reached) return 'done';
    return index === reached && !ENDED.includes(a.status) ? 'current' : 'waiting';
  };
  return [
    { id: 'written', label: a.status === 'pending_approval' ? 'Waiting for approval' : 'Written', state: a.status === 'pending_approval' ? 'current' : state(0), at: a.createdAt },
    { id: 'approved', label: 'Approved', state: state(1), at: a.approvedAt },
    { id: 'paid', label: 'Paid', state: state(2), at: a.paidAt },
    { id: 'used', label: 'Used against invoices', state: state(3), at: null },
  ];
}

const cents = (v: string): number => Math.round(Number(v) * 100);

/** How much of a paid advance has been set against invoices, as a whole percentage (never above 100). */
export function usedPercent(a: Pick<AdvanceFacts, 'amount' | 'used'>): number {
  const whole = cents(a.amount);
  if (!(whole > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round((cents(a.used) / whole) * 100)));
}

/** What is still to be set against invoices, two decimals. */
export function leftToUse(a: Pick<AdvanceFacts, 'amount' | 'used'>): string {
  return (Math.max(0, cents(a.amount) - cents(a.used)) / 100).toFixed(2);
}

/** The advance as a share of the order total, as a whole percentage (0 when the order has no total). */
export function shareOfOrder(amount: string, orderTotal: string): number {
  const total = cents(orderTotal);
  return total > 0 ? Math.round((cents(amount) / total) * 100) : 0;
}

/** Whether the advance is late: still waiting to be paid on a day before today. Days are plain `YYYY-MM-DD`, so they compare as text. */
export function isOverdue(a: Pick<AdvanceFacts, 'status' | 'dueDate'>, today: string): boolean {
  return a.dueDate !== null && (a.status === 'draft' || a.status === 'pending_approval' || a.status === 'approved') && a.dueDate < today;
}

/** The amounts offered as a tap when asking for an advance: a quarter, a half and all of what is allowed. */
export function amountChoices(ceiling: string): { label: string; amount: string }[] {
  const top = cents(ceiling);
  if (!(top > 0)) return [];
  return [25, 50, 100].map((p) => ({ label: `${String(p)}%`, amount: (Math.round((top * p) / 100) / 100).toFixed(2) }));
}
