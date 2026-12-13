/**
 * The proforma invoice: a request for payment made from a quote, before the sale is final. It belongs to the quote stage. Once the
 * quote has become an order it is closed, and from then on only the tax invoice and the documents of a sale that has happened are
 * shown or printed. Pure rules and words; where the facts come from is the server's business.
 */

export type ProformaState = 'open' | 'order_placed' | 'settled' | 'lapsed' | 'withdrawn';

export interface ProformaFacts {
  quoteStatus: string;
  approvalStatus: string;
  /** The order the quote became; null while it is still a quote. */
  orderId: string | null;
  /** The number of the tax invoice (or first part invoice) raised for that order; null until there is one. */
  settledBy: string | null;
  validUntil: Date | null;
}

export const PROFORMA_STATE_WORDS: Record<ProformaState, { label: string; tone: 'amber' | 'sky' | 'green' | 'gray' | 'red' }> = {
  open: { label: 'Awaiting payment', tone: 'amber' },
  order_placed: { label: 'Order placed', tone: 'sky' },
  settled: { label: 'Settled by invoice', tone: 'green' },
  lapsed: { label: 'Lapsed', tone: 'gray' },
  withdrawn: { label: 'Withdrawn', tone: 'gray' },
};

export const PROFORMA_FILTERS = ['all', 'open', 'order_placed', 'settled', 'closed'] as const;
export type ProformaFilter = (typeof PROFORMA_FILTERS)[number];
export const isProformaFilter = (value: unknown): value is ProformaFilter => typeof value === 'string' && (PROFORMA_FILTERS as readonly string[]).includes(value);

/** Where the proforma stands. The order and the invoice are the quote's and the invoices' own facts, read, never copied. */
export function proformaStateOf(f: ProformaFacts, now: Date): ProformaState {
  if (f.settledBy !== null) return 'settled';
  if (f.orderId !== null || f.quoteStatus === 'converted' || f.quoteStatus === 'converting') return 'order_placed';
  if (f.quoteStatus === 'cancelled' || f.quoteStatus === 'rejected') return 'withdrawn';
  if (f.quoteStatus === 'expired' || (f.validUntil !== null && f.validUntil.getTime() < now.getTime())) return 'lapsed';
  return 'open';
}

/** The quote's states a proforma can be made in: the ones a quote can also be sent in, and after the customer has said yes. */
const ISSUABLE = ['draft', 'approved', 'sent', 'accepted'];
const NEEDS_APPROVAL = ['pending', 'rejected', 'draft'];

/** Why a proforma cannot be made, shown or printed for this quote now, in words; null when it can. Only an open one can. */
export function proformaRefusal(f: ProformaFacts, now: Date, orderNumber?: string | null): string | null {
  const state = proformaStateOf(f, now);
  if (state === 'settled') return `This proforma invoice was settled by tax invoice ${f.settledBy ?? ''}. Use the tax invoice.`;
  if (state === 'order_placed') return `This quote has become ${orderNumber === undefined || orderNumber === null || orderNumber === '' ? 'an order' : `order ${orderNumber}`}, so its proforma invoice can no longer be printed or sent. Use the tax invoice once it is raised.`;
  if (state === 'withdrawn') return 'This quote was cancelled or turned down, so a proforma invoice cannot be made from it.';
  if (state === 'lapsed') return 'This quote is past its valid-until date, so a proforma invoice cannot be made from it. Make a revision with a new date.';
  if (f.quoteStatus === 'pending_approval' || NEEDS_APPROVAL.includes(f.approvalStatus)) return 'This quote needs its approval before a proforma invoice can be made.';
  if (!ISSUABLE.includes(f.quoteStatus)) return 'A proforma invoice cannot be made from a quote in this state.';
  return null;
}
