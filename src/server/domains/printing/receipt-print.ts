import { labelled, orElse, usable } from '@/lib/values';
import { isSlipPaper } from '@/lib/print-profiles';
import { renderReceiptPdf } from '@/server/adapters/pdf/pdfkit-receipt.adapter';
import { renderSlipPdf, type SlipModel } from '@/server/adapters/pdf/pdfkit-slip.adapter';
import type { PrintOptions } from '@/server/adapters/pdf/print-options';
import type { ReceiptDocument } from '@/server/domains/finance/receivables/receipt-document';

const money = (amount: string, currency: string): string => `${currency} ${Number(amount).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A payment receipt as it reads on a roll: the same facts, in one column. */
export function receiptSlip(receipt: ReceiptDocument, generatedOn: string): SlipModel {
  const { company } = receipt;
  const balance = Number(receipt.itemsTotal) - Number(receipt.applied);
  const cheque = receipt.cheque;
  const totals: [string, string, boolean][] = [];
  if (receipt.items.length > 0) totals.push(['Total of items', money(receipt.itemsTotal, receipt.currency), false]);
  totals.push(['Amount received', money(receipt.amount, receipt.currency), true]);
  if (balance > 0.004 && receipt.items.length > 0) totals.push(['Not covered', money(balance.toFixed(2), receipt.currency), false]);
  const notes = [
    receipt.isDeposit ? 'Kept on the customer’s account as an advance.' : null,
    Number(receipt.unapplied) > 0 && !receipt.isDeposit ? `Not yet applied to an invoice: ${money(receipt.unapplied, receipt.currency)}` : null,
    receipt.moreItems > 0 ? `and ${String(receipt.moreItems)} more ${receipt.moreItems === 1 ? 'item' : 'items'} (in the total)` : null,
    receipt.status === 'reversed' ? `THIS RECEIPT WAS REVERSED${usable(receipt.reversedOn) ? ` ON ${receipt.reversedOn}` : ''} AND IS NO LONGER PROOF OF PAYMENT.` : null,
  ].filter((n): n is string => n !== null);
  return {
    heading: [
      orElse(company.tradingName, company.legalName),
      [company.streetAddress, company.city].filter(usable).join(', '),
      labelled('Tel ', orElse(company.tel, company.phone)) ?? '',
      labelled('PIN ', company.kraPin) ?? '',
    ].filter(usable),
    title: 'Payment receipt',
    facts: [
      ['Receipt', receipt.number],
      ['Date', receipt.paymentDate],
      ['From', receipt.customer.name],
      ['Method', receipt.method],
      ...(usable(receipt.reference) ? [['Reference', receipt.reference] as [string, string]] : []),
      ...(cheque === null ? [] : [['Cheque', `No. ${cheque.number}`] as [string, string]]),
      ...(usable(receipt.receivedBy) ? [['Received by', receipt.receivedBy] as [string, string]] : []),
    ],
    items: receipt.items.map((i) => ({ description: i.description, quantity: i.quantity, unit: i.unit, price: i.unitPrice === null ? '' : Number(i.unitPrice).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), amount: Number(i.amount).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })),
    totals,
    notes,
    footer: `Produced on ${generatedOn}. Keep as proof of payment.`,
  };
}

/** Draws the receipt for the paper it was set to print on: the single-column slip for a narrow roll, the full page otherwise. */
export function renderReceiptPrintout(receipt: ReceiptDocument, generatedOn: string, options: PrintOptions): Promise<Buffer> {
  if (isSlipPaper(options.paper)) return renderSlipPdf(receiptSlip(receipt, generatedOn), options.paper, options.marks, `Receipt ${receipt.number}`);
  return renderReceiptPdf(receipt, generatedOn, options);
}
