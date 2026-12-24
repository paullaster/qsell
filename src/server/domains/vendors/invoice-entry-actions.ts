'use server';

import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { vendors } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { run, type FinanceResult } from '@/server/domains/finance/action-runner';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { ProfileError, type PortalActor } from './profile-service';
import { INVOICE_IMPORT_MAX } from './invoice-lines-service';
import { UUID, headerOf, idOf, lineFormsOf, list, notesOf, obj, pageOf, rowOf, selectorOf, str } from './invoice-action-input';

const PATHS = ['/admin/vendors/invoices'];
interface Failed {
  failed: { error: string; problems: Record<string, string> };
}
const isFailed = (value: unknown): value is Failed => typeof value === 'object' && value !== null && 'failed' in value;
export type EntryResult<T> = { ok: true; data: T } | { ok: false; error: string; problems?: Record<string, string>; forbidden?: true };

/**
 * Every action of a staff member recording an invoice for a vendor: one permission (`supplier_invoices:create`), the person and the company from the
 * session, the vendor from the invoice itself. A refusal about a field comes back with the field named, as the vendor's own screen gets it.
 */
async function entry<T>(action: string, fn: (ctx: FinanceContext, as: (invoiceId: string) => Promise<PortalActor>) => Promise<T>, paths: string[] = []): Promise<EntryResult<T>> {
  const res: FinanceResult<T | Failed> = await run('supplier_invoices:create', { surface: 'invoices/entry', action }, async (ctx) => {
    try {
      return await fn(ctx, async (invoiceId) => await getContainer().invoiceEntry.actorFor(ctx, idOf(invoiceId)));
    } catch (error) {
      if (error instanceof ProfileError) return { failed: { error: error.message, problems: error.problems } };
      throw error;
    }
  }, paths);
  if (!res.ok) return res.forbidden === true ? { ok: false, error: res.error, forbidden: true } : { ok: false, error: res.error };
  if (isFailed(res.data)) return { ok: false, ...res.data.failed };
  return { ok: true, data: res.data };
}

export async function startEntryAction(poId: string, vendorInvoiceNo: string) {
  return await entry('start', async (ctx) => {
    if (typeof poId !== 'string' || !UUID.test(poId)) throw new FinanceError('NOT_FOUND', 'Choose the order this invoice is for.');
    return await getContainer().invoiceEntry.start(ctx, { poId, vendorInvoiceNo: str(vendorInvoiceNo, 60) });
  }, PATHS);
}

/** The draft being recorded, with the vendor's name, without its lines. */
export async function entryViewAction(invoiceId: string) {
  return await entry('view', async (ctx, as) => {
    const me = await as(invoiceId);
    const view = await getContainer().invoicePortal.view(me, idOf(invoiceId));
    const [v] = await drizzleDb.select({ name: vendors.legalName }).from(vendors).where(eq(vendors.id, me.vendorId));
    return { ...view, vendorName: v?.name ?? '', companyId: ctx.companyId };
  });
}

export async function entryLinesAction(invoiceId: string, q: unknown) {
  return await entry('lines', async (_c, as) => await getContainer().invoiceLines.page(await as(invoiceId), idOf(invoiceId), pageOf(q)));
}
export async function entrySummaryAction(invoiceId: string) {
  return await entry('summary', async (_c, as) => await getContainer().invoiceLines.summary(await as(invoiceId), idOf(invoiceId)));
}
export async function saveEntryLinesAction(invoiceId: string, lines: unknown) {
  return await entry('lines_save', async (_c, as) => await getContainer().invoiceLines.save(await as(invoiceId), idOf(invoiceId), lineFormsOf(lines, 500)));
}
export async function importEntryRowsAction(invoiceId: string, rows: unknown) {
  return await entry('lines_import', async (_c, as) => await getContainer().invoiceLines.importRows(await as(invoiceId), idOf(invoiceId), list(rows, INVOICE_IMPORT_MAX).map(rowOf)));
}
export async function addEntryOpenLinesAction(invoiceId: string) {
  return await entry('lines_add', async (_c, as) => await getContainer().invoiceLines.addOpen(await as(invoiceId), idOf(invoiceId)));
}
export async function changeEntryLinesAction(invoiceId: string, s: unknown, mode: unknown) {
  return await entry('lines_change', async (_c, as) => await getContainer().invoiceLines.change(await as(invoiceId), idOf(invoiceId), selectorOf(s), { mode: mode === 'order_price' ? 'order_price' : 'all_room' }));
}
export async function removeEntryLinesAction(invoiceId: string, s: unknown) {
  return await entry('lines_remove', async (_c, as) => await getContainer().invoiceLines.remove(await as(invoiceId), idOf(invoiceId), selectorOf(s)));
}

export async function saveEntryDetailsAction(invoiceId: string, input: unknown) {
  return await entry('save', async (_c, as) => {
    const x = obj(input);
    await getContainer().invoicePortal.saveDetails(await as(invoiceId), idOf(invoiceId), { header: headerOf(x.header), deliveryNotes: notesOf(x.deliveryNotes), invoiceFileId: str(x.invoiceFileId, 40) });
  });
}

/** Records the invoice: it lands as Submitted, in the queue, like one the vendor sent. */
export async function recordEntryAction(invoiceId: string) {
  return await entry('record', async (ctx, as) => await getContainer().invoicePortal.submit(await as(invoiceId), ctx.companyId, idOf(invoiceId)), PATHS);
}

/** Drops a draft nobody needs. It stays on record and its number can be used again. */
export async function discardEntryAction(invoiceId: string, reason: string) {
  return await entry('discard', async (_c, as) => {
    await getContainer().invoicePortal.close(await as(invoiceId), idOf(invoiceId), str(reason));
  }, PATHS);
}
