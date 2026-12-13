import type { EmailParts, EmailTable } from './email-templates/render';

/** The mails a shopper gets about their order: placed, and payment received. Pure: the words and the rules; the sending is the server's. */

export const ORDER_EMAIL_KINDS = ['placed', 'paid'] as const;
export type OrderEmailKind = (typeof ORDER_EMAIL_KINDS)[number];
export const isOrderEmailKind = (value: unknown): value is OrderEmailKind => typeof value === 'string' && (ORDER_EMAIL_KINDS as readonly string[]).includes(value);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The address to write to, or null when the order has none that can be right (the shopper may leave it out). */
export const usableEmail = (value: string | null | undefined): string | null => {
  const address = (value ?? '').trim().toLowerCase();
  return EMAIL.test(address) ? address : null;
};

export interface OrderEmailFacts {
  tradingName: string;
  customerName: string;
  orderNumber: string;
  /** Each line as the shopper bought it: its name, how many, and what it came to. */
  lines: { name: string; quantity: string; unit: string; unitPrice: string; amount: string }[];
  subtotal: string;
  tax: string;
  shipping: string | null;
  total: string;
  /** How the order is to be paid or was paid, in words. */
  paymentWords: string;
  /** The payment reference the provider gave, when there is one. */
  reference: string | null;
  /** On account or pay on delivery: nothing is due now. */
  payLater: 'account' | 'door' | null;
  trackUrl: string;
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

const payFlags = (payLater: 'account' | 'door' | null): Record<string, string> => ({ payAtDoor: payLater === 'door' ? 'yes' : '', onAccount: payLater === 'account' ? 'yes' : '', payOnline: payLater === null ? 'yes' : '' });

/** What the shopper's mail needs: which template, its values, and the rows (what was ordered and the totals) the system adds under the words. */
/** What was ordered, as a table: the item, its quantity, the unit of measure it was bought in, the price per unit and what it came to. */
const itemsTable = (f: OrderEmailFacts): EmailTable => ({
  columns: [{ label: 'Item', align: 'left' }, { label: 'Qty', align: 'right' }, { label: 'Unit', align: 'left' }, { label: 'Unit price', align: 'right' }, { label: 'Amount', align: 'right' }],
  rows: f.lines.map((l) => [l.name, l.quantity, l.unit, l.unitPrice, l.amount]),
});

export function orderEmail(kind: OrderEmailKind, f: OrderEmailFacts): EmailParts {
  const table = itemsTable(f);
  const money: [string, string][] = [['Subtotal', f.subtotal], ['Tax', f.tax], ...(f.shipping === null ? [] : ([['Delivery', f.shipping]] as [string, string][])), ['Total', f.total]];
  const vars = { tradingName: f.tradingName, firstName: firstName(f.customerName), orderNumber: f.orderNumber, ...payFlags(f.payLater) };
  if (kind === 'paid') {
    return { key: 'shop_order_paid_customer', vars, details: [['Order', f.orderNumber], ...(f.reference === null ? [] : ([['Payment reference', f.reference]] as [string, string][])), ['Paid by', f.paymentWords], ...money], table };
  }
  return { key: 'shop_order_placed_customer', vars, details: [['Order', f.orderNumber], ['Payment', f.paymentWords], ...money], table };
}

export interface StaffOrderEmailFacts extends OrderEmailFacts {
  customerEmail: string | null;
  customerPhone: string | null;
}

/** The alert to the company's own people that a web shop order was placed or paid: who, how to reach them, what and how much. */
export function staffOrderEmail(kind: OrderEmailKind, f: StaffOrderEmailFacts): EmailParts {
  const table = itemsTable(f);
  const who = f.customerName.trim() === '' ? 'A shopper' : f.customerName.trim();
  const contact: [string, string][] = [
    ['Customer', who],
    ...(f.customerEmail === null || f.customerEmail === '' ? [] : ([['Email', f.customerEmail]] as [string, string][])),
    ...(f.customerPhone === null || f.customerPhone === '' ? [] : ([['Phone', f.customerPhone]] as [string, string][])),
  ];
  const vars = { tradingName: f.tradingName, customerName: who, orderNumber: f.orderNumber, total: f.total, ...payFlags(f.payLater) };
  if (kind === 'paid') {
    return { key: 'shop_order_paid_staff', vars, details: [['Order', f.orderNumber], ...contact, ['Paid by', f.paymentWords], ...(f.reference === null ? [] : ([['Payment reference', f.reference]] as [string, string][])), ['Total', f.total]], table };
  }
  return { key: 'shop_order_placed_staff', vars, details: [['Order', f.orderNumber], ...contact, ['Payment', f.paymentWords], ['Total', f.total]], table };
}
