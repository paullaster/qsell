import { usable } from '@/lib/values';
import { VOUCHER_KIND, VOUCHER_STATUS, type VoucherKind, type VoucherStatus } from '@/lib/vendor-payment';
import type { CompanyProfile } from '@/server/ports/communications';

/** Which of the two printouts: the voucher the company signs and files, or the advice the vendor receives. */
export type VoucherPrintMode = 'voucher' | 'remittance';

/** What the printed voucher holds. A detail that was not written is not here, so it is not drawn. Pure. */
export interface PaymentVoucherDocument {
  mode: VoucherPrintMode;
  number: string;
  status: string;
  kind: string;
  vendorName: string;
  currency: string;
  amount: string;
  discount: string | null;
  withholding: string | null;
  tolerance: string | null;
  cash: string;
  method: string;
  destination: string | null;
  cheque: string | null;
  reference: string | null;
  paidOn: string | null;
  writtenOn: string;
  narration: string | null;
  advanceFor: string | null;
  /** `invoices` for a supplier's invoices; `items` for the lines of a payment to any other payee. */
  layout: 'invoices' | 'items';
  lines: { invoiceNo: string; ours: string; total: string; paid: string }[];
  /** Who did each step and when, for the signature block of the voucher. A step that has not happened is missing. */
  steps: { label: string; name: string | null; at: string }[];
  company: CompanyProfile;
}

export interface PaymentVoucherInput {
  voucher: {
    number: string | null;
    status: VoucherStatus;
    kind: VoucherKind;
    currency: string;
    amount: string;
    discountAmount: string;
    withholdingAmount: string;
    toleranceAmount: string;
    cashAmount: string;
    destination: string | null;
    chequeNo: string | null;
    paymentReference: string | null;
    paidOn: string | null;
    narration: string | null;
    createdAt: string;
    approvedAt: string | null;
    paidAt: string | null;
  };
  vendorName: string;
  methodName: string;
  createdName: string | null;
  approvedName: string | null;
  paidName: string | null;
  advance: { orderNumber: string; reason: string } | null;
  lines: { vendorInvoiceNo: string; number: string; invoiceTotal: string; amount: string }[];
}

const some = (v: string): string | null => (Number(v) > 0 ? v : null);
const money = (v: string): string => {
  const [whole = '0', frac = '00'] = Number(v).toFixed(2).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
};

/** `day` writes an instant as a date for the page; `at` writes it with the time. The business's own zone is the caller's concern. */
export function buildPaymentVoucherDocument(mode: VoucherPrintMode, i: PaymentVoucherInput, company: CompanyProfile, format: { day: (iso: string) => string; at: (iso: string) => string }): PaymentVoucherDocument {
  const v = i.voucher;
  const steps: PaymentVoucherDocument['steps'] = [
    { label: 'Prepared', name: i.createdName, at: format.at(v.createdAt) },
    ...(v.approvedAt === null ? [] : [{ label: 'Approved', name: i.approvedName, at: format.at(v.approvedAt) }]),
    ...(v.paidAt === null ? [] : [{ label: 'Paid', name: i.paidName, at: format.at(v.paidAt) }]),
  ];
  return {
    mode,
    number: v.number ?? '',
    status: VOUCHER_STATUS[v.status].label,
    kind: VOUCHER_KIND[v.kind],
    vendorName: i.vendorName,
    currency: v.currency,
    amount: money(v.amount),
    discount: some(v.discountAmount) === null ? null : money(v.discountAmount),
    withholding: some(v.withholdingAmount) === null ? null : money(v.withholdingAmount),
    tolerance: some(v.toleranceAmount) === null ? null : money(v.toleranceAmount),
    cash: money(v.cashAmount),
    method: i.methodName,
    destination: usable(v.destination) ? v.destination : null,
    cheque: usable(v.chequeNo) ? v.chequeNo : null,
    reference: usable(v.paymentReference) ? v.paymentReference : null,
    paidOn: v.paidOn,
    writtenOn: format.day(v.createdAt),
    narration: usable(v.narration) ? v.narration : null,
    advanceFor: i.advance === null ? null : `Order ${i.advance.orderNumber}${usable(i.advance.reason) ? `: ${i.advance.reason}` : ''}`,
    layout: v.kind === 'source' ? 'items' : 'invoices',
    lines: i.lines.map((l) => ({ invoiceNo: l.vendorInvoiceNo, ours: l.number, total: money(l.invoiceTotal), paid: money(l.amount) })),
    steps,
    company,
  };
}

export const paymentVoucherFileName = (mode: VoucherPrintMode, number: string): string => `${mode === 'voucher' ? 'payment-voucher' : 'remittance-advice'}-${number.replace(/[^A-Za-z0-9-]/g, '')}.pdf`;

/** The lines to print: the invoices a supplier voucher pays, or the lines of a payment to any other payee (what it is for, with the amount in both amount columns). */
export function printableLines(found: { lines: { vendorInvoiceNo: string; number: string; invoiceTotal: string; amount: string }[]; payeeLines: { description: string; amount: string }[] }): PaymentVoucherInput['lines'] {
  if (found.payeeLines.length > 0) return found.payeeLines.map((l) => ({ vendorInvoiceNo: l.description, number: '', invoiceTotal: l.amount, amount: l.amount }));
  return found.lines;
}
