/**
 * The advance payment as Finance's document: its kinds, statuses, the views and filter of its register, what a person may do to a row,
 * and the checks a request must pass. Pure: the screen and the server both use it, and the server checks again.
 */

export type AdvanceKind = 'supplier' | 'salary' | 'expense';
export type AdvanceStatus = 'draft' | 'pending_approval' | 'approved' | 'paid' | 'applied' | 'refunded' | 'written_off' | 'cancelled';
type Tone = 'gray' | 'amber' | 'sky' | 'green' | 'red';

export const ADVANCE_KIND: Record<AdvanceKind, string> = { supplier: 'Supplier advance', salary: 'Salary advance', expense: 'Expense advance' };
export const ADVANCE_KIND_HINT: Record<AdvanceKind, string> = {
  supplier: 'Paid to a supplier before delivery, on an order. It is set against the supplier’s invoice.',
  salary: 'Paid to a member of staff and taken back from pay, in instalments.',
  expense: 'Paid to a member of staff to spend for the business. Each receipt accounts for part of it and any rest is returned.',
};
export const STAFF_KINDS: readonly AdvanceKind[] = ['salary', 'expense'];
export const isStaffKind = (k: AdvanceKind): boolean => k !== 'supplier';

const cents = (v: string): number => Math.round(Number(v) * 100);
const money = (c: number): string => (c / 100).toFixed(2);

/** What is left to recover or account for, two decimals. */
export const leftOf = (a: { amount: string; recovered: string }): string => money(Math.max(0, cents(a.amount) - cents(a.recovered)));

/** How much is recovered, as a whole percentage, never above 100. */
export function recoveredPercent(a: { amount: string; recovered: string }): number {
  const whole = cents(a.amount);
  return whole > 0 ? Math.min(100, Math.max(0, Math.round((cents(a.recovered) / whole) * 100))) : 0;
}

export interface StatusFacts { status: AdvanceStatus; kind: AdvanceKind; amount: string; recovered: string }

/** The status in the words of the person reading it: a paid staff advance being taken back is "In recovery". */
export function statusWords(a: StatusFacts): { label: string; tone: Tone } {
  const partly = cents(a.recovered) > 0;
  switch (a.status) {
    case 'draft': return { label: 'Draft', tone: 'gray' };
    case 'pending_approval': return { label: 'Waiting for approval', tone: 'amber' };
    case 'approved': return { label: 'Approved, to be paid', tone: 'sky' };
    case 'paid': return isStaffKind(a.kind) ? { label: partly ? 'In recovery' : 'Paid', tone: partly ? 'amber' : 'sky' } : { label: partly ? 'Part used' : 'Paid', tone: partly ? 'amber' : 'sky' };
    case 'applied': return { label: isStaffKind(a.kind) ? 'Cleared' : 'Used up', tone: 'green' };
    case 'refunded': return { label: 'Refunded', tone: 'gray' };
    case 'written_off': return { label: 'Written off', tone: 'red' };
    case 'cancelled': return { label: 'Cancelled', tone: 'gray' };
  }
}

export const ADVANCE_VIEWS = [
  { id: 'approve', label: 'To approve', statuses: ['pending_approval'] },
  { id: 'pay', label: 'To pay', statuses: ['approved'] },
  { id: 'recovery', label: 'Out and not cleared', statuses: ['paid'] },
  { id: 'cleared', label: 'Cleared', statuses: ['applied', 'refunded', 'written_off'] },
  { id: 'all', label: 'All', statuses: ['draft', 'pending_approval', 'approved', 'paid', 'applied', 'refunded', 'written_off', 'cancelled'] },
] as const satisfies readonly { id: string; label: string; statuses: readonly AdvanceStatus[] }[];
export type AdvanceView = (typeof ADVANCE_VIEWS)[number]['id'];

export const readAdvanceView = (v: unknown): AdvanceView => ADVANCE_VIEWS.find((x) => x.id === v)?.id ?? 'all';
export const statusesOfAdvanceView = (v: AdvanceView): readonly AdvanceStatus[] => ADVANCE_VIEWS.find((x) => x.id === v)?.statuses ?? [];

export interface AdvanceFilter { view: AdvanceView; search: string; kind: '' | AdvanceKind; from: string; to: string }
export const EMPTY_ADVANCE_FILTER: AdvanceFilter = { view: 'all', search: '', kind: '', from: '', to: '' };

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A filter read from an untrusted request: anything not understood is dropped. */
export function readAdvanceFilter(raw: Record<string, unknown>): AdvanceFilter {
  const kind = text(raw.kind, 12);
  const day = (v: unknown): string => {
    const d = text(v, 10);
    return PLAIN_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ? d : '';
  };
  return { view: readAdvanceView(raw.view), search: text(raw.search, 80), kind: kind === 'supplier' || kind === 'salary' || kind === 'expense' ? kind : '', from: day(raw.from), to: day(raw.to) };
}

export const advanceNarrowedBy = (f: AdvanceFilter): number => [f.kind, f.from, f.to].filter((x) => x !== '').length;

export type AdvanceAction = 'submit' | 'approve' | 'send_back' | 'pay' | 'recover' | 'refund' | 'write_off' | 'cancel';
export const ACTION_LABEL: Record<AdvanceAction, string> = { submit: 'Send for approval', approve: 'Approve', send_back: 'Send back', pay: 'Pay', recover: 'Record recovery', refund: 'Ask for a refund', write_off: 'Write off', cancel: 'Cancel' };

export interface Can { create: boolean; approve: boolean; pay: boolean; recover: boolean; writeOff: boolean; refund: boolean; /** The company lets the writer approve their own advance. */ approveOwn?: boolean }
export interface ActionFacts { status: AdvanceStatus; kind: AdvanceKind; createdBy: string | null; amount: string; recovered: string }

/**
 * What the person may do to one advance, from what they are allowed and what state it is in. Nobody approves their own. A supplier advance is used against the supplier's invoices
 * from the invoice, so it is refunded or written off here but never recovered.
 */
export function actionsFor(a: ActionFacts, can: Can, me: string | null): AdvanceAction[] {
  const mine = me !== null && a.createdBy === me;
  const out: AdvanceAction[] = [];
  if (a.status === 'draft' && can.create) out.push('submit');
  if (a.status === 'pending_approval' && can.approve && (!mine || can.approveOwn === true)) out.push('approve', 'send_back');
  if (a.status === 'approved' && can.pay && isStaffKind(a.kind)) out.push('pay');
  if (a.status === 'paid' && cents(leftOf(a)) > 0) {
    if (isStaffKind(a.kind) && can.recover) out.push('recover');
    if (!isStaffKind(a.kind) && can.refund) out.push('refund');
    if (can.writeOff) out.push('write_off');
  }
  if ((a.status === 'draft' || a.status === 'pending_approval' || a.status === 'approved') && can.create) out.push('cancel');
  return out;
}

/** The ways a staff advance is cleared, with what each one debits. */
export const RECOVERY_KIND = {
  instalment: { label: 'Taken from pay', hint: 'The instalment is taken from the person’s pay. Choose the account the pay owed to them is kept in.', account: 'Pay owed to staff' },
  receipt: { label: 'Receipt for spending', hint: 'Something the person spent for the business, with its receipt. Choose the expense account it belongs to.', account: 'Expense account' },
  cash: { label: 'Cash handed back', hint: 'Money the person returned. Choose the bank or cash account it went into.', account: 'Paid into' },
  write_off: { label: 'Written off', hint: '', account: 'Expense account' },
} as const;

export interface AdvanceForm {
  kind: AdvanceKind;
  payeeRef: string;
  amount: string;
  reason: string;
  dueDate: string;
  instalments: string;
}

export interface AdvanceLimits { salary: string; expense: string }

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

/** What is wrong with a staff advance request, by field. The server runs the same check against the company's own limits. */
export function checkStaffAdvance(f: AdvanceForm, limits: AdvanceLimits): Partial<Record<keyof AdvanceForm, string>> {
  const out: Partial<Record<keyof AdvanceForm, string>> = {};
  if (!isStaffKind(f.kind)) out.kind = 'Choose salary or expense advance.';
  if (f.payeeRef.trim() === '') out.payeeRef = 'Choose who is paid.';
  if (!AMOUNT.test(f.amount.trim()) || Number(f.amount) <= 0) out.amount = 'Give the amount as a figure above zero.';
  else {
    const limit = cents(f.kind === 'salary' ? limits.salary : limits.expense);
    if (limit > 0 && cents(f.amount) > limit) out.amount = `The most for ${f.kind === 'salary' ? 'a salary' : 'an expense'} advance is ${money(limit)}.`;
  }
  if (f.reason.trim().length < 3) out.reason = 'Say what the advance is for.';
  if (f.dueDate.trim() !== '' && !PLAIN_DAY.test(f.dueDate.trim())) out.dueDate = 'Give the day as year, month, day.';
  if (f.kind === 'salary') {
    const n = Number(f.instalments);
    if (!Number.isInteger(n) || n < 1 || n > 24) out.instalments = 'Take it back over 1 to 24 pay periods.';
  }
  return out;
}

/** The size of one instalment, two decimals (the last one takes the rounding). */
export function instalmentOf(amount: string, instalments: number): string {
  return instalments > 0 ? money(Math.floor(cents(amount) / instalments)) : amount;
}

/** The last day an expense advance can be accounted for, from the day it was paid. Plain days in, a plain day out. */
export function retireBy(paidOn: string, days: number): string {
  const d = new Date(`${paidOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** An expense advance still not accounted for after its deadline. */
export const isLate = (a: { status: AdvanceStatus; kind: AdvanceKind; deadline: string | null }, today: string): boolean => a.status === 'paid' && a.kind === 'expense' && a.deadline !== null && a.deadline < today;

/** The narrowing as an address query (what the download links carry); only what differs from the default. */
export function advanceFilterQuery(f: AdvanceFilter): string {
  const q = new URLSearchParams();
  if (f.view !== 'all') q.set('view', f.view);
  if (f.search !== '') q.set('search', f.search);
  if (f.kind !== '') q.set('kind', f.kind);
  if (f.from !== '') q.set('from', f.from);
  if (f.to !== '') q.set('to', f.to);
  return q.toString();
}

export type StepState = 'done' | 'current' | 'waiting';
export interface AdvanceStep { id: 'written' | 'approved' | 'paid' | 'cleared'; label: string; state: StepState; at: string | null }

/** Which step each status has reached: steps before it are done, it is the one in hand. */
const REACHED: Record<AdvanceStatus, number> = { draft: 0, pending_approval: 0, approved: 2, paid: 3, applied: 4, refunded: 3, written_off: 4, cancelled: 1 };

const endWords = (a: Pick<StatusFacts, 'kind' | 'status'>): string => {
  if (!isStaffKind(a.kind)) return 'Used against invoices';
  return a.status === 'written_off' ? 'Written off' : 'Cleared';
};

/** The four steps an advance goes through, as a person reads them: written, approved, paid, cleared (or used, for a supplier's). */
export function advanceSteps(a: StatusFacts & { createdAt: string; approvedAt: string | null; paidAt: string | null }): AdvanceStep[] {
  const reached = REACHED[a.status];
  const state = (i: number): StepState => {
    if (i < reached) return 'done';
    return i === reached && a.status !== 'cancelled' ? 'current' : 'waiting';
  };
  const waiting = a.status === 'pending_approval';
  return [
    { id: 'written', label: waiting ? 'Waiting for approval' : 'Written', state: waiting ? 'current' : state(0), at: a.createdAt },
    { id: 'approved', label: 'Approved', state: state(1), at: a.approvedAt },
    { id: 'paid', label: 'Paid', state: state(2), at: a.paidAt },
    { id: 'cleared', label: endWords(a), state: state(3), at: null },
  ];
}

/** The kind a new advance form starts on: an order means a supplier advance; otherwise the one asked for, an expense advance by default. */
export function startingKind(hasOrder: boolean, asked: AdvanceKind | null): AdvanceKind {
  if (hasOrder) return 'supplier';
  return asked === 'salary' ? 'salary' : 'expense';
}

/** The limit that applies to a kind (a supplier advance has none of its own: the order total is its limit). */
export function limitOf(kind: AdvanceKind, limits: AdvanceLimits): string | null {
  if (kind === 'salary') return limits.salary;
  return kind === 'expense' ? limits.expense : null;
}

/** What is wrong with a supplier advance request, by field: the amount and the reason. */
export function checkSupplierAdvance(amount: string, reason: string): Partial<Record<'amount' | 'reason', string>> {
  const out: Partial<Record<'amount' | 'reason', string>> = {};
  if (!AMOUNT.test(amount.trim()) || Number(amount) <= 0) out.amount = 'Give the amount as a figure above zero.';
  if (reason.trim().length < 3) out.reason = 'Say what the advance is for.';
  return out;
}

/** The amounts offered as a tap when asking for an advance on an order: a quarter, a half and all of what is allowed. */
export function amountChoices(ceiling: string): { label: string; amount: string }[] {
  const top = cents(ceiling);
  if (!(top > 0)) return [];
  return [25, 50, 100].map((p) => ({ label: `${String(p)}%`, amount: money(Math.round((top * p) / 100)) }));
}

/** What a person is told while an advance waits for approval, so the page never leaves them wondering whose turn it is. */
export function waitingNote(a: { status: AdvanceStatus; createdBy: string | null }, me: string | null, canApprove: boolean, approveOwn = false): string | null {
  if (a.status !== 'pending_approval') return null;
  if (me !== null && a.createdBy === me && !approveOwn) return 'You wrote this advance, so another person approves it. To approve your own, turn that on under Settings, Advance Payment, or set up an approval workflow whose step lets people approve their own requests.';
  return canApprove ? null : 'It waits for a person with the right to approve advances.';
}

/** An advance that was needed by a day that has passed and is still not paid. */
export const isPastDue = (a: { status: AdvanceStatus; dueDate: string | null }, today: string): boolean => a.dueDate !== null && (a.status === 'draft' || a.status === 'pending_approval' || a.status === 'approved') && a.dueDate < today;

/** The advance as a share of the order total, as a whole percentage (0 when the order has no total). */
export function shareOfOrder(amount: string, orderTotal: string | null): number {
  const total = orderTotal === null ? 0 : cents(orderTotal);
  return total > 0 ? Math.round((cents(amount) / total) * 100) : 0;
}

export type ApprovalMode = 'own_and_voucher' | 'voucher_only';
export const APPROVAL_MODES: readonly { value: ApprovalMode; label: string; hint: string }[] = [
  { value: 'own_and_voucher', label: 'The advance, then its payment voucher', hint: 'Someone approves the advance first, and the payment voucher is approved again before the money goes.' },
  { value: 'voucher_only', label: 'Its payment voucher only', hint: 'The advance is ready for payment once it is sent. The payment voucher is the one approval.' },
];
export const readApprovalMode = (v: unknown): ApprovalMode => (v === 'voucher_only' ? 'voucher_only' : 'own_and_voucher');

/** The age bands an unrecovered advance is listed in, by days since it was paid. */
export const AGE_BANDS = [
  { id: 'd0_30', label: 'Up to 30 days', from: 0, to: 30 },
  { id: 'd31_60', label: '31 to 60 days', from: 31, to: 60 },
  { id: 'd61_90', label: '61 to 90 days', from: 61, to: 90 },
  { id: 'd91_plus', label: 'Over 90 days', from: 91, to: Number.POSITIVE_INFINITY },
] as const;
export type AgeBand = (typeof AGE_BANDS)[number]['id'];

/** The band an advance paid this many days ago falls in. A future date counts as the youngest. */
export function bandOf(days: number): AgeBand {
  const found = AGE_BANDS.find((b) => days >= b.from && days <= b.to);
  return found?.id ?? 'd0_30';
}

export interface AgeingFilter { kind: '' | AdvanceKind; asOf: string }
export function readAgeingFilter(raw: Record<string, unknown>, today: string): AgeingFilter {
  const kind = text(raw.kind, 12);
  const asOf = text(raw.asOf, 10);
  return { kind: kind === 'supplier' || kind === 'salary' || kind === 'expense' ? kind : '', asOf: PLAIN_DAY.test(asOf) && !Number.isNaN(Date.parse(`${asOf}T00:00:00Z`)) ? asOf : today };
}
export const ageingQuery = (f: AgeingFilter): string => {
  const q = new URLSearchParams();
  if (f.kind !== '') q.set('kind', f.kind);
  q.set('asOf', f.asOf);
  return q.toString();
};

export type AdvancePurpose = 'goods' | 'service' | 'capital';
export const ADVANCE_PURPOSE: Record<AdvancePurpose, string> = { goods: 'Goods', service: 'A service', capital: 'A capital asset' };
export const ADVANCE_PURPOSE_HINT: Record<AdvancePurpose, string> = {
  goods: 'Held with the supplier until the goods arrive, then set against their invoice.',
  service: 'Paid ahead for a service, such as rent or a year of software. It is charged to expense month by month and is not set against an invoice.',
  capital: 'Held as a capital advance until the asset is delivered, then set against the supplier’s invoice for it.',
};

const addMonths = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const total = (m - 1) + n;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${String(year)}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};

/**
 * The months a service advance is charged to expense over: one a month from the starting day (kept on the same day of the month, or the
 * last day of a shorter one), each an equal share of the whole, the first months taking the whole cents and the last the rounding.
 */
export function amortisationSchedule(amountCents: number, months: number, startsOn: string): { dueOn: string; cents: number }[] {
  if (!Number.isInteger(months) || months < 1 || amountCents <= 0) return [];
  const each = Math.floor(amountCents / months);
  return Array.from({ length: months }, (_, i) => ({ dueOn: addMonths(startsOn, i), cents: i === months - 1 ? amountCents - each * (months - 1) : each }));
}

/** What is wrong with the purpose of a supplier advance, by field. */
export function checkPurpose(f: { purpose: AdvancePurpose; months: string; startsOn: string; expenseAccountId: string }): Partial<Record<'months' | 'startsOn' | 'expenseAccountId', string>> {
  const out: Partial<Record<'months' | 'startsOn' | 'expenseAccountId', string>> = {};
  if (f.purpose !== 'service') return out;
  const n = Number(f.months);
  if (!Number.isInteger(n) || n < 1 || n > 120) out.months = 'Give the months as 1 to 120.';
  if (!PLAIN_DAY.test(f.startsOn.trim())) out.startsOn = 'Give the day it starts as year, month, day.';
  if (f.expenseAccountId.trim() === '') out.expenseAccountId = 'Choose the expense account each month is charged to.';
  return out;
}
