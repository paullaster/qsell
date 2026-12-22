'use server';

import { getContainer } from '@/server/di/container';
import { portal } from './portal-runner';
import { INVOICE_IMPORT_MAX } from './invoice-lines-service';
import { UUID, headerOf, idOf, lineFormsOf, list, notesOf, obj, pageOf, rowOf, selectorOf, str } from './invoice-action-input';

export async function vendorInvoicesAction(before: { createdAt: string; id: string } | null = null) {
  return await portal('invoice_list', async (me) => {
    const cursor = before !== null && typeof before === 'object' && UUID.test(before.id) && before.createdAt.length <= 40 ? { createdAt: before.createdAt, id: before.id } : null;
    return await getContainer().invoicePortal.list(me.vendorId, cursor);
  });
}

export async function invoiceableOrdersAction() {
  return await portal('invoice_orders', async (me) => await getContainer().invoicePortal.orders(me.vendorId));
}

export async function vendorInvoiceAction(invoiceId: string) {
  return await portal('invoice_view', async (me) => await getContainer().invoicePortal.view(me, idOf(invoiceId)));
}

export async function startInvoiceAction(poId: string, vendorInvoiceNo: string) {
  return await portal('invoice_start', async (me) => await getContainer().invoicePortal.start(me, me.companyId, { poId: idOf(poId), vendorInvoiceNo: str(vendorInvoiceNo, 60) }));
}

/** Starts an invoice from a UBL 2.1 invoice file (its text): the draft a person would have made, with the file's quantities and prices. */
export async function startInvoiceFromUblAction(xml: string) {
  return await portal('invoice_start_ubl', async (me) => await getContainer().edi.startInvoice(me, me.companyId, str(xml, 1_000_001)), 'vendor_submit');
}

/** Saves the header, the delivery notes and the scan. The lines save themselves, a page at a time. */
export async function saveInvoiceDetailsAction(invoiceId: string, input: unknown) {
  return await portal('invoice_save', async (me) => {
    const x = obj(input);
    await getContainer().invoicePortal.saveDetails(me, idOf(invoiceId), { header: headerOf(x.header), deliveryNotes: notesOf(x.deliveryNotes), invoiceFileId: str(x.invoiceFileId, 40) });
  });
}

export async function invoiceLinesAction(invoiceId: string, q: unknown) {
  return await portal('invoice_lines', async (me) => await getContainer().invoiceLines.page(me, idOf(invoiceId), pageOf(q)));
}

export async function invoiceSummaryAction(invoiceId: string) {
  return await portal('invoice_summary', async (me) => await getContainer().invoiceLines.summary(me, idOf(invoiceId)));
}

export async function saveInvoiceLinesAction(invoiceId: string, lines: unknown) {
  return await portal('invoice_lines_save', async (me) => await getContainer().invoiceLines.save(me, idOf(invoiceId), lineFormsOf(lines, 500)));
}

export async function importInvoiceRowsAction(invoiceId: string, rows: unknown) {
  return await portal('invoice_lines_import', async (me) => await getContainer().invoiceLines.importRows(me, idOf(invoiceId), list(rows, INVOICE_IMPORT_MAX).map(rowOf)));
}

export async function addInvoiceOpenLinesAction(invoiceId: string) {
  return await portal('invoice_lines_add', async (me) => await getContainer().invoiceLines.addOpen(me, idOf(invoiceId)));
}

export async function changeInvoiceLinesAction(invoiceId: string, s: unknown, mode: unknown) {
  return await portal('invoice_lines_change', async (me) => await getContainer().invoiceLines.change(me, idOf(invoiceId), selectorOf(s), { mode: mode === 'order_price' ? 'order_price' : 'all_room' }));
}

export async function removeInvoiceLinesAction(invoiceId: string, s: unknown) {
  return await portal('invoice_lines_remove', async (me) => await getContainer().invoiceLines.remove(me, idOf(invoiceId), selectorOf(s)));
}

export async function submitInvoiceAction(invoiceId: string) {
  return await portal('invoice_submit', async (me) => await getContainer().invoicePortal.submit(me, me.companyId, idOf(invoiceId)), 'vendor_submit');
}

export async function recallInvoiceAction(invoiceId: string) {
  return await portal('invoice_recall', async (me) => {
    await getContainer().invoicePortal.recall(me, idOf(invoiceId));
  });
}

export async function closeInvoiceAction(invoiceId: string, reason: string) {
  return await portal('invoice_close', async (me) => {
    await getContainer().invoicePortal.close(me, idOf(invoiceId), str(reason));
  });
}
