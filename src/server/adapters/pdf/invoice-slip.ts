import { labelled, orElse, usable } from '@/lib/values';
import type { InvoicePayload } from '@/server/ports/communications';
import type { SlipModel } from './pdfkit-slip.adapter';

const figure = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number, currency: string): string => `${currency} ${figure(n)}`;
const qty = (n: number, unit?: string | null): string => `${String(Math.round(n * 1000) / 1000)}${usable(unit) ? ` ${unit}` : ''}`;

const TITLES: Record<InvoicePayload['documentType'], string> = {
  tax_invoice: 'Tax invoice',
  proforma: 'Proforma invoice',
  sales_quote: 'Sales quotation',
};

/** An invoice, proforma or quotation as it reads on a narrow roll: the same facts in one column. */
export function invoiceSlip(payload: InvoicePayload): SlipModel {
  const { company, currency } = payload;
  const title = usable(payload.documentTitle) ? payload.documentTitle : TITLES[payload.documentType];
  const taxRows = payload.taxRows ?? (payload.tax > 0 ? [{ label: orElse(payload.taxLabel, 'Tax'), amount: payload.tax }] : []);
  const items = payload.items
    .filter((i) => i.kind !== 'section')
    .map((i) => ({ description: i.name, quantity: `${qty(i.quantity, i.unit)} × ${figure(i.unitPrice)}`, amount: figure(i.totalPrice) }));
  const totals: [string, string, boolean][] = [['Subtotal', money(payload.subtotal, currency), false]];
  for (const row of taxRows) totals.push([row.label, money(row.amount, currency), false]);
  if (payload.shippingFee > 0) totals.push(['Delivery', money(payload.shippingFee, currency), false]);
  totals.push(['Total', money(payload.totalAmount, currency), true]);
  return {
    heading: [
      orElse(company.tradingName, company.legalName),
      [company.streetAddress, company.city].filter(usable).join(', '),
      labelled('Tel ', orElse(company.tel, company.phone)) ?? '',
      labelled('PIN ', company.kraPin) ?? '',
    ].filter(usable),
    title,
    facts: [
      ['No.', payload.invoiceNumber],
      ['Date', payload.issuedAt.slice(0, 10)],
      ['Order', payload.orderNumber],
      ['Customer', payload.customer.name],
      ...(usable(payload.customer.kraPin) ? [['Customer PIN', payload.customer.kraPin] as [string, string]] : []),
      ...(payload.documentType === 'tax_invoice' ? [['Payment', payload.paymentStatus] as [string, string]] : []),
      ...(usable(payload.validUntil) ? [['Valid until', payload.validUntil] as [string, string]] : []),
    ],
    items,
    totals,
    notes: [payload.paymentDetails ?? '', payload.paymentTerms ?? '', payload.notes ?? ''].filter(usable),
    footer: orElse(company.invoiceFooterNote, ''),
  };
}
