import { ProfileError } from './profile-service';
import { INVOICE_CALL_MAX, type InvoiceSelector } from './invoice-lines-service';
import type { DeliveryNoteForm, InvoiceHeaderForm } from '@/lib/supplier-invoice';

/** Reading what a screen sent for an invoice, the same way for the vendor's own screen and for the staff member recording for a vendor. Nothing here is believed: the service checks it again. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const idOf = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new ProfileError('NOT_FOUND', 'That invoice does not exist.');
  return value;
};
export const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
export const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
export const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
export const whole = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
};

export function headerOf(value: unknown): InvoiceHeaderForm {
  const h = obj(value);
  return { vendorInvoiceNo: str(h.vendorInvoiceNo, 60), invoiceDate: str(h.invoiceDate, 12), dueDate: str(h.dueDate, 12), notes: str(h.notes, 1100), declaration: h.declaration === true, etimsInvoiceNo: str(h.etimsInvoiceNo, 60), etimsVerificationUrl: str(h.etimsVerificationUrl, 320) };
}
export const notesOf = (value: unknown): DeliveryNoteForm[] => list(value, 30).map((n) => ({ noteNo: str(obj(n).noteNo, 60), noteDate: str(obj(n).noteDate, 12), fileId: str(obj(n).fileId, 40) }));
export const selectorOf = (value: unknown): InvoiceSelector => {
  const x = obj(value);
  if (x.all === true) return { all: true };
  if (typeof x.query === 'string') return { query: x.query.slice(0, 80) };
  return { ids: list(x.ids, INVOICE_CALL_MAX).map((i) => idOf(i)) };
};
export const rowOf = (value: unknown) => ({ row: whole(obj(value).row, 0), code: str(obj(value).code, 80), quantity: str(obj(value).quantity, 20), price: str(obj(value).price, 20), unit: str(obj(value).unit, 20) });
export const pageOf = (q: unknown) => {
  const x = obj(q);
  return { query: str(x.query, 80), offset: Math.max(0, whole(x.offset, 0)), limit: Math.min(200, Math.max(1, whole(x.limit, 50))) };
};
export const lineFormsOf = (lines: unknown, max: number) => list(lines, max).map((l) => ({ poLineId: str(obj(l).poLineId, 40), quantity: str(obj(l).quantity, 20), unitPrice: str(obj(l).unitPrice, 20) }));
