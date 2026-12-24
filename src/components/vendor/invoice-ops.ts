import {
  addInvoiceOpenLinesAction,
  changeInvoiceLinesAction,
  closeInvoiceAction,
  importInvoiceRowsAction,
  invoiceLinesAction,
  invoiceSummaryAction,
  recallInvoiceAction,
  removeInvoiceLinesAction,
  saveInvoiceDetailsAction,
  saveInvoiceLinesAction,
  submitInvoiceAction,
} from '@/server/domains/vendors/invoice-portal-actions';
import {
  addEntryOpenLinesAction,
  changeEntryLinesAction,
  discardEntryAction,
  importEntryRowsAction,
  entryLinesAction,
  entrySummaryAction,
  recordEntryAction,
  removeEntryLinesAction,
  saveEntryDetailsAction,
  saveEntryLinesAction,
} from '@/server/domains/vendors/invoice-entry-actions';

type Reply<T> = { ok: true; data: T } | { ok: false; error: string; problems?: Record<string, string> };
type Data<F extends (...a: never[]) => Promise<unknown>> = Awaited<ReturnType<F>> extends infer R ? (R extends { ok: true; data: infer D } ? D : never) : never;

/**
 * What the invoice editor calls. The vendor's own screen and a staff member recording an invoice for a vendor are the same editor over the same lines;
 * each is given its own set of actions here, so the editor never knows which one it is.
 */
export interface InvoiceOps {
  lines: (q: { query: string; offset: number; limit: number }) => Promise<Reply<Data<typeof invoiceLinesAction>>>;
  summary: () => Promise<Reply<Data<typeof invoiceSummaryAction>>>;
  saveLines: (lines: { poLineId: string; quantity: string; unitPrice: string }[]) => Promise<Reply<Data<typeof saveInvoiceLinesAction>>>;
  importRows: (rows: { row: number; code: string; quantity: string; price: string; unit: string }[]) => Promise<Reply<Data<typeof importInvoiceRowsAction>>>;
  addOpen: () => Promise<Reply<Data<typeof addInvoiceOpenLinesAction>>>;
  change: (s: unknown, mode: 'all_room' | 'order_price') => Promise<Reply<Data<typeof changeInvoiceLinesAction>>>;
  remove: (s: unknown) => Promise<Reply<Data<typeof removeInvoiceLinesAction>>>;
  saveDetails: (input: unknown) => Promise<Reply<unknown>>;
  submit: () => Promise<Reply<{ number: string }>>;
  close: (reason: string) => Promise<Reply<unknown>>;
  recall?: () => Promise<Reply<unknown>>;
  /** Stores a scan or a delivery note and answers with its id. */
  upload: (file: File) => Promise<{ id: string; name: string } | string>;
  /** Where a stored file is opened from. */
  fileHref: (fileId: string) => string;
}

async function post(url: string, file: File, extra?: Record<string, string>): Promise<{ id: string; name: string } | string> {
  const body = new FormData();
  body.set('file', file);
  for (const [k, v] of Object.entries(extra ?? {})) body.set(k, v);
  try {
    const response = await fetch(url, { method: 'POST', body });
    const result = (await response.json()) as { ok: boolean; error?: string; data?: { id: string; name: string } };
    if (result.ok && result.data !== undefined) return result.data;
    return result.error ?? 'The upload failed. Please try again.';
  } catch {
    return 'The upload failed. Check your connection and try again.';
  }
}

export const vendorOps = (id: string): InvoiceOps => ({
  lines: (q) => invoiceLinesAction(id, q),
  summary: () => invoiceSummaryAction(id),
  saveLines: (l) => saveInvoiceLinesAction(id, l),
  importRows: (r) => importInvoiceRowsAction(id, r),
  addOpen: () => addInvoiceOpenLinesAction(id),
  change: (s, mode) => changeInvoiceLinesAction(id, s, mode),
  remove: (s) => removeInvoiceLinesAction(id, s),
  saveDetails: (i) => saveInvoiceDetailsAction(id, i),
  submit: () => submitInvoiceAction(id),
  close: (reason) => closeInvoiceAction(id, reason),
  recall: () => recallInvoiceAction(id),
  upload: (file) => post('/api/vendor/invoice-files', file),
  fileHref: (fileId) => `/api/vendor/files/${fileId}`,
});

export const staffOps = (id: string): InvoiceOps => ({
  lines: (q) => entryLinesAction(id, q),
  summary: () => entrySummaryAction(id),
  saveLines: (l) => saveEntryLinesAction(id, l),
  importRows: (r) => importEntryRowsAction(id, r),
  addOpen: () => addEntryOpenLinesAction(id),
  change: (s, mode) => changeEntryLinesAction(id, s, mode),
  remove: (s) => removeEntryLinesAction(id, s),
  saveDetails: (i) => saveEntryDetailsAction(id, i),
  submit: () => recordEntryAction(id),
  close: (reason) => discardEntryAction(id, reason),
  upload: (file) => post('/api/admin/supplier-invoices/files', file, { invoice: id }),
  fileHref: (fileId) => `/api/admin/vendors/invoice-files/${fileId}`,
});
