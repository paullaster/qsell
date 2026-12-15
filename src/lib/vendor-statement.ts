import { guardFormula, toCsv, UTF8_BOM } from './csv';
import { statementAddsUp, statementDate, statementPeriodText } from './customer-statement';

/**
 * A statement of account with a supplier, from the buyer's side: what the supplier invoiced and charged (which increases what is
 * owed), what was paid and credited (which reduces it), the balance brought forward and the closing balance owed, with the open
 * invoices aged by how late they are. One set of words for the screen, the PDF and the CSV so the three always read the same.
 */
export const SUPPLIER_STATEMENT_WORDS = {
  title: 'Supplier Statement',
  supplier: 'Supplier',
  details: 'Statement details',
  supplierNumber: 'Supplier no.',
  statementDate: 'Statement date',
  period: 'Statement period',
  currency: 'Currency',
  paymentTerms: 'Payment terms',
  summary: 'Account summary',
  broughtForward: 'Balance brought forward',
  charges: 'Invoices and other charges',
  payments: 'Payments and credits',
  closing: 'Closing balance owed',
  aged: 'Aged analysis of open invoices',
  transactions: 'Transactions',
  empty: 'There are no transactions in this period.',
} as const;

export const SUPPLIER_STATEMENT_NOTES: readonly string[] = [
  'Charges are invoices and other amounts that increase what we owe the supplier. Payments and credits are payments made and credit notes that reduce it.',
  'A balance shown with a minus sign is an amount the supplier owes us (an advance or a credit not yet used).',
  'Open invoices are aged from their due date as at the statement date.',
  'This statement is produced by the accounting system from the posted supplier ledger. Transactions run from the oldest to the newest.',
];

export interface SupplierStatementLine {
  id: string;
  date: string;
  /** What the document is, in words: Invoice, Credit note, Payment, Advance, Refund. */
  kind: string;
  /** Our number for it. */
  document: string;
  /** The supplier's own number (their invoice number), when it has one. */
  theirNumber: string;
  description: string;
  dueDate: string | null;
  /** Increases what is owed; empty when the line is a reduction. */
  charge: string;
  /** Reduces what is owed; empty when the line is an increase. */
  payment: string;
  /** What was owed after this line. */
  balance: string;
  /** What is still open on this document (an invoice not yet fully paid or credited); empty when nothing is. */
  open: string;
}

export interface SupplierStatementAgeBucket {
  label: string;
  amount: string;
  count: number;
}

export interface SupplierStatement {
  vendorName: string;
  vendorNumber: string;
  vendorTaxId: string;
  vendorAddress: readonly string[];
  vendorContact: string;
  paymentTerms: string;
  currency: string;
  statementDate: string;
  from: string;
  to: string;
  ageing: readonly SupplierStatementAgeBucket[];
  openingBalance: string;
  totalCharges: string;
  totalPayments: string;
  closingBalance: string;
  /** Oldest first, each with the balance after it. */
  lines: readonly SupplierStatementLine[];
}

const KIND_WORDS: Record<string, string> = { invoice: 'Invoice', credit_memo: 'Credit note', payment: 'Payment', advance: 'Advance', refund: 'Refund' };
export const ledgerKindWords = (type: string): string => KIND_WORDS[type] ?? type;

const money = (c: number): string => (c / 100).toFixed(2);

export interface LedgerRow {
  id: string;
  date: string;
  type: string;
  documentNo: string;
  theirNumber: string | null;
  description: string | null;
  dueDate: string | null;
  /** Positive when it increases what is owed to the supplier, negative when it reduces it. */
  amountCents: number;
  /** What is still open on it, in the same sign as the amount. */
  remainingCents: number;
}

/** Turns the ledger rows of a period (oldest first) and the balance brought forward into the lines, totals and closing balance of a statement. */
export function statementFigures(openingCents: number, rows: readonly LedgerRow[]): { lines: SupplierStatementLine[]; openingBalance: string; totalCharges: string; totalPayments: string; closingBalance: string } {
  let running = openingCents;
  let charges = 0;
  let payments = 0;
  const lines = rows.map((r): SupplierStatementLine => {
    running += r.amountCents;
    if (r.amountCents > 0) charges += r.amountCents;
    else payments += -r.amountCents;
    return {
      id: r.id,
      date: r.date,
      kind: ledgerKindWords(r.type),
      document: r.documentNo,
      theirNumber: r.theirNumber ?? '',
      description: r.description ?? '',
      dueDate: r.dueDate,
      charge: r.amountCents > 0 ? money(r.amountCents) : '',
      payment: r.amountCents < 0 ? money(-r.amountCents) : '',
      balance: money(running),
      open: r.remainingCents === 0 ? '' : money(r.remainingCents),
    };
  });
  return { lines, openingBalance: money(openingCents), totalCharges: money(charges), totalPayments: money(payments), closingBalance: money(running) };
}

/** A statement that does not add up is never issued: it is read by suppliers and auditors. */
export const supplierStatementAddsUp = (s: Pick<SupplierStatement, 'openingBalance' | 'totalCharges' | 'totalPayments' | 'closingBalance' | 'lines'>): boolean => {
  const last = s.lines.at(-1)?.balance ?? s.openingBalance;
  return statementAddsUp(s.openingBalance, s.totalCharges, s.totalPayments, s.closingBalance) && statementAddsUp(last, '0', '0', s.closingBalance);
};

export function supplierStatementFileName(vendorNumber: string, format: 'pdf' | 'csv', from: string, to: string): string {
  const safe = (v: string, fallback: string): string => {
    const s = v.replace(/[^A-Za-z0-9._-]+/g, '-');
    return s === '' ? fallback : s;
  };
  const range = from === '' && to === '' ? '' : `-${safe(from, 'from')}-${safe(to, 'to')}`;
  return `supplier-statement-${safe(vendorNumber, 'supplier')}${range}.${format}`;
}

export function buildSupplierStatementCsv(s: SupplierStatement): string {
  const text = (v: string): string => guardFormula(v);
  const W = SUPPLIER_STATEMENT_WORDS;
  const rows: (readonly string[])[] = [
    [W.title],
    [W.supplier, text(s.vendorName)],
    ...(s.vendorNumber === '' ? [] : [[W.supplierNumber, text(s.vendorNumber)]]),
    ...(s.vendorTaxId === '' ? [] : [['Tax ID', text(s.vendorTaxId)]]),
    [W.statementDate, statementDate(s.statementDate)],
    [W.period, statementPeriodText(s.from, s.to)],
    ...(s.currency === '' ? [] : [[W.currency, s.currency]]),
    ...(s.paymentTerms === '' ? [] : [[W.paymentTerms, text(s.paymentTerms)]]),
    [],
    [W.summary],
    [W.broughtForward, s.openingBalance],
    [W.charges, s.totalCharges],
    [W.payments, s.totalPayments],
    [W.closing, s.closingBalance],
    [],
    [W.aged, ''],
    ...s.ageing.map((b) => [b.label, b.amount]),
    [],
    [W.transactions],
    ['Date', 'Type', 'Our number', 'Supplier’s number', 'Details', 'Due date', 'Charges', 'Payments', 'Still open', 'Balance owed'],
    ...s.lines.map((l) => [statementDate(l.date), l.kind, text(l.document), text(l.theirNumber), text(l.description), statementDate(l.dueDate), l.charge, l.payment, l.open, l.balance]),
  ];
  return UTF8_BOM + toCsv(rows);
}

/** How late an open invoice is as at a day, in whole days (negative while it is not yet due). */
export const daysLate = (dueDate: string, asAt: string): number => Math.floor((Date.parse(asAt) - Date.parse(dueDate)) / 86_400_000);

export const AGEING_LABELS = ['Not yet due', '1–30 days late', '31–60 days late', '61–90 days late', 'Over 90 days late'] as const;

/** Which ageing bucket an invoice that is `late` days late belongs to. */
export const ageingIndex = (late: number): number => {
  if (late <= 0) return 0;
  if (late <= 30) return 1;
  if (late <= 60) return 2;
  return late <= 90 ? 3 : 4;
};

export interface StatementPeriod {
  id: string;
  label: string;
  from: string;
  to: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number): string => `${String(y)}-${pad(m)}-${pad(d)}`;

/** The periods a statement is most often asked for, worked out from today (YYYY-MM-DD). "All time" has no dates. */
export function statementPeriods(today: string): StatementPeriod[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const lastDay = (yy: number, mm: number): number => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const quarterStart = Math.floor((m - 1) / 3) * 3 + 1;
  return [
    { id: 'month', label: 'This month', from: iso(y, m, 1), to: today },
    { id: 'last-month', label: 'Last month', from: iso(prevY, prevM, 1), to: iso(prevY, prevM, lastDay(prevY, prevM)) },
    { id: 'quarter', label: 'This quarter', from: iso(y, quarterStart, 1), to: today },
    { id: 'year', label: 'This year', from: iso(y, 1, 1), to: today },
    { id: 'all', label: 'All time', from: '', to: '' },
  ];
}
