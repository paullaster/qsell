import { refusalText } from './separation';
import { has } from '@/lib/values';

export type VoucherStatus = 'draft' | 'pending_approval' | 'approved' | 'paid' | 'reversed' | 'cancelled';
export type VoucherKind = 'invoices' | 'advance' | 'on_account' | 'source';
export type PayeeType = 'vendor' | 'employee' | 'authority' | 'custodian' | 'other';

export const PAYEE_TYPE: Record<PayeeType, string> = { vendor: 'Supplier', employee: 'Employee', authority: 'Tax or other authority', custodian: 'Petty cash custodian', other: 'Someone else' };

type Tone = 'green' | 'amber' | 'red' | 'sky' | 'gray';

export const VOUCHER_STATUS: Record<VoucherStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'gray' },
  pending_approval: { label: 'Waiting for approval', tone: 'amber' },
  approved: { label: 'Approved, to be paid', tone: 'sky' },
  paid: { label: 'Paid', tone: 'green' },
  reversed: { label: 'Reversed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'gray' },
};

export const VOUCHER_KIND: Record<VoucherKind, string> = { invoices: 'Payment of invoices', advance: 'Advance payment', on_account: 'Payment on account', source: 'Other payment' };

/** States in which a voucher still holds a claim on the invoices (or the advance) it names. */
export const LIVE_VOUCHER: readonly VoucherStatus[] = ['draft', 'pending_approval', 'approved'];

/** No built-in figure: a company chooses the value from which a payment needs a third person. Until it does, the rule is not applied. */
export const DEFAULT_THREE_EYES_ABOVE_CENTS = 0;

const money = (s: string): boolean => /^\d+(\.\d{1,2})?$/.test(s.trim()) && Number(s) > 0;
export const toCents = (s: string): number => Math.round(Number(s) * 100);
export const fromCents = (c: number): string => (c / 100).toFixed(2);

export interface VoucherHeaderForm {
  kind: VoucherKind;
  vendorId: string;
  methodId: string;
  narration: string;
  /** For an advance voucher: the advance payment document being paid. */
  advanceId: string;
  /** For a payment on account: how much, since there is no invoice to say. */
  amount?: string;
}

export interface AllocationForm {
  purchaseInvoiceId: string;
  amount: string;
  /** Close what is left on the invoice after this payment as tolerance (only when small enough). */
  closeRemainder?: boolean;
}

export function checkVoucherHeader(h: VoucherHeaderForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!has(h.vendorId)) p.vendorId = 'Choose the vendor.';
  if (!has(h.methodId)) p.methodId = 'Choose how it will be paid.';
  if (h.narration.length > 500) p.narration = 'The note is too long (500 characters at most).';
  if (h.kind === 'advance' && !has(h.advanceId)) p.advanceId = 'Choose the advance payment to pay.';
  if (h.kind === 'on_account') {
    if (!money(h.amount ?? '')) p.amount = 'Enter the amount to pay, above zero (up to 2 decimals).';
    if (h.narration.trim() === '') p.narration = 'Say what the payment on account is for.';
  }
  return p;
}

export interface OpenItem {
  purchaseInvoiceId: string;
  /** What is still open on the invoice, less what other vouchers already hold, in cents. */
  availableCents: number;
}

/** Each allocation is a positive amount, for an invoice that is open, once, and within what is available. */
export function checkAllocations(items: readonly OpenItem[], allocations: readonly AllocationForm[]): { problems: Record<string, string>; totalCents: number } {
  const problems: Record<string, string> = {};
  const byId = new Map(items.map((i) => [i.purchaseInvoiceId, i.availableCents]));
  const seen = new Set<string>();
  let totalCents = 0;
  if (allocations.length === 0) problems.allocations = 'Choose at least one invoice to pay.';
  allocations.forEach((a, i) => {
    const key = `allocation.${String(i)}`;
    if (seen.has(a.purchaseInvoiceId)) problems[key] = 'Each invoice can be on the voucher once.';
    seen.add(a.purchaseInvoiceId);
    if (!money(a.amount)) {
      problems[key] = 'Enter the amount to pay, above zero (up to 2 decimals).';
      return;
    }
    const available = byId.get(a.purchaseInvoiceId);
    if (available === undefined) problems[key] = 'That invoice is not open for this vendor.';
    else if (toCents(a.amount) > available) problems[key] = `Only ${fromCents(available)} of this invoice is open for payment.`;
    else totalCents += toCents(a.amount);
  });
  return { problems, totalCents };
}

/** Above the configured value, three different people must create, approve and release a payment. */
export const needsThreePeople = (amountCents: number, thresholdCents: number): boolean => thresholdCents > 0 && amountCents >= thresholdCents;

/** Returns the plain reason an approver is not allowed, or null. */
export function approvalRefusal(approver: string, creator: string | null): string | null {
  if (creator !== null && approver === creator) return refusalText('prepared this payment', 'approve', 'payments');
  return null;
}

/** Returns the plain reason a releaser is not allowed, or null. Releasing is paying: the money leaves. */
export function releaseRefusal(releaser: string, creator: string | null, approver: string | null, threePeople: boolean): string | null {
  if (!threePeople) return null;
  if (releaser === creator || releaser === approver) return 'This payment is large enough that a third person, who neither prepared nor approved it, has to pay it.';
  return null;
}

export type AgeBucket = 'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus';
export const AGE_BUCKETS: { key: AgeBucket; label: string }[] = [
  { key: 'not_due', label: 'Not yet due' },
  { key: 'd1_30', label: '1–30 days late' },
  { key: 'd31_60', label: '31–60 days late' },
  { key: 'd61_90', label: '61–90 days late' },
  { key: 'd90_plus', label: 'Over 90 days late' },
];

const DAY = 86_400_000;

/** Which age column an open invoice falls in on `asOf` (both YYYY-MM-DD). With no due date the invoice date stands in. */
export function ageBucket(dueDate: string | null, invoiceDate: string, asOf: string): AgeBucket {
  const due = Date.parse(`${dueDate ?? invoiceDate}T00:00:00Z`);
  const days = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - due) / DAY);
  if (days <= 0) return 'not_due';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

/** The quick views of the vouchers list, each the vouchers in the statuses named. Anything from the browser is read here, so a made-up view falls back to "all". */
export const VOUCHER_VIEWS = [
  { id: 'approve', label: 'To approve', statuses: ['pending_approval'] },
  { id: 'pay', label: 'To pay', statuses: ['approved'] },
  { id: 'paid', label: 'Paid', statuses: ['paid'] },
  { id: 'all', label: 'All', statuses: ['draft', 'pending_approval', 'approved', 'paid', 'reversed', 'cancelled'] },
] as const satisfies readonly { id: string; label: string; statuses: readonly VoucherStatus[] }[];
export type VoucherView = (typeof VOUCHER_VIEWS)[number]['id'];
export const readVoucherView = (v: unknown): VoucherView => VOUCHER_VIEWS.find((x) => x.id === v)?.id ?? 'all';
export const statusesOfView = (view: VoucherView): readonly VoucherStatus[] => VOUCHER_VIEWS.find((x) => x.id === view)?.statuses ?? [];

/** What narrows the vouchers list. Read from an untrusted request: anything unexpected falls back to "no narrowing". */
export interface VoucherFilter {
  view: VoucherView;
  search: string;
  kind: '' | VoucherKind;
  /** Written on or after / on or before, as plain days. */
  from: string;
  to: string;
}
export const EMPTY_VOUCHER_FILTER: VoucherFilter = { view: 'all', search: '', kind: '', from: '', to: '' };

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function readVoucherFilter(raw: Record<string, unknown>): VoucherFilter {
  const kind = text(raw.kind, 12);
  const day = (v: unknown): string => {
    const d = text(v, 10);
    return PLAIN_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ? d : '';
  };
  return {
    view: readVoucherView(raw.view),
    search: text(raw.search, 80),
    kind: kind === 'invoices' || kind === 'advance' || kind === 'on_account' || kind === 'source' ? kind : '',
    from: day(raw.from),
    to: day(raw.to),
  };
}

/** The narrowing as an address query (what the download links carry); only what differs from the default. */
export function voucherFilterQuery(f: VoucherFilter): string {
  const q = new URLSearchParams();
  if (f.view !== 'all') q.set('view', f.view);
  if (f.search !== '') q.set('search', f.search);
  if (f.kind !== '') q.set('kind', f.kind);
  if (f.from !== '') q.set('from', f.from);
  if (f.to !== '') q.set('to', f.to);
  return q.toString();
}

/** How many narrowing choices are in use, not counting the search box or the view. */
export const voucherNarrowedBy = (f: VoucherFilter): number => [f.kind, f.from, f.to].filter((x) => x !== '').length;

/** What an earlier voucher tells a person who is about to send a look-alike: its number, when it was written and where it stands. */
export interface LookAlike {
  number: string | null;
  status: VoucherStatus;
  createdOn: string;
}

/** The refusal for a payment that looks like one already made, in words that name the earlier voucher. */
export function duplicateWords(found: readonly LookAlike[], days: number): string {
  const first = found[0];
  if (first === undefined) return '';
  const which = `${first.number ?? 'a draft'} (${VOUCHER_STATUS[first.status].label.toLowerCase()}, written ${first.createdOn})`;
  const more = found.length > 1 ? ` and ${String(found.length - 1)} more` : '';
  return `This looks like a payment already made: ${which}${more} is to the same payee for the same amount within ${String(days)} days. If it is a second payment on purpose, someone allowed to can send it anyway and say why.`;
}

/** Whether a payment of this size needs a supporting document before it goes for approval. */
export const needsDocument = (amountCents: number, aboveCents: number, documents: number): boolean => aboveCents > 0 && amountCents >= aboveCents && documents === 0;

export const EVIDENCE_WORDS = 'A payment of this size needs a supporting document first. Add the invoice copy, a receipt or the bank slip to the voucher, then send it.';
