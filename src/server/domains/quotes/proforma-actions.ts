'use server';

import { revalidatePath } from 'next/cache';
import { canPermission, requirePermission } from '@/server/domains/access-control/guard';
import { PrintRefused } from '@/server/domains/printing/print-log';
import { proformaPrinting } from '@/server/domains/printing/proforma-printing';
import { isProformaFilter } from '@/lib/proforma';
import { ProformaService, type ProformaPage, type ProformaView } from './proforma-service';
import type { QuoteInput } from './service';
import { runQuoteAction } from './run';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH = '/admin/quotes';
const PROFORMAS = '/admin/proforma-invoices/list';
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Words that are safe to show: the proforma rules refuse in plain sentences; anything else stays in the log. */
const SAYABLE = /^(This quote|This proforma|A proforma|Add the products|Add a customer email|Emailing quotes|Proforma invoice|The proforma invoice|Quote not found|Someone who can|Choose|Enter|Add )/;

const service = () => new ProformaService();

function said(error: unknown, where: string): string {
  if (error instanceof PrintRefused) return error.message;
  const text = error instanceof Error ? error.message : '';
  if (SAYABLE.test(text) && text.length < 260) return text;
  console.error(`[proforma] ${where}`, error);
  return 'The proforma invoice could not be prepared just now. Please try again.';
}

/** Staff: one page of the proforma invoices, newest first, narrowed by words or by where they stand. The request is untrusted. */
export async function proformaPageAction(raw: unknown): Promise<Result<ProformaPage>> {
  await requirePermission('quotes:read');
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  try {
    return {
      ok: true,
      data: await service().page({
        ...(typeof input.query === 'string' ? { query: input.query } : {}),
        ...(isProformaFilter(input.filter) ? { filter: input.filter } : {}),
        cursor: typeof input.cursor === 'string' ? input.cursor : null,
      }),
    };
  } catch (error) {
    console.error('[proforma] list', error);
    return { ok: false, error: 'The proforma invoices could not be loaded. Please try again.' };
  }
}

/** Staff: the proforma of a quote as a PDF to download. The first time, it is made and numbered (needs permission to change quotes). */
export async function proformaPdfAction(quoteId: unknown): Promise<Result<{ proformaNumber: string; filename: string; pdfBase64: string }>> {
  const userId = await requirePermission('quotes:read');
  if (typeof quoteId !== 'string' || !UUID.test(quoteId)) return { ok: false, error: 'That quote could not be found.' };
  try {
    const made = await service().pdf(userId, quoteId, { mayIssue: await canPermission('quotes:update'), printing: await proformaPrinting({ quoteId, channel: 'download', userId }) });
    revalidatePath(PATH);
    return { ok: true, data: made };
  } catch (error) {
    return { ok: false, error: said(error, 'pdf') };
  }
}

/** Staff: emails the proforma of a quote to the customer. Needs permission to change quotes, because it can make the proforma. */
export async function proformaEmailAction(quoteId: unknown): Promise<Result<{ proformaNumber: string; sentTo: string }>> {
  const userId = await requirePermission('quotes:update');
  if (typeof quoteId !== 'string' || !UUID.test(quoteId)) return { ok: false, error: 'That quote could not be found.' };
  try {
    const sent = await service().email(userId, quoteId, { mayIssue: true, printing: await proformaPrinting({ quoteId, channel: 'email', userId }) });
    revalidatePath(PATH);
    return { ok: true, data: sent };
  } catch (error) {
    return { ok: false, error: said(error, 'email') };
  }
}

/**
 * Staff: raises a proforma invoice on its own. The form is checked and priced by the same rules as a quotation, on the server; nothing
 * the browser says about prices or totals is believed. `replaces` is the proforma this one is a revision of, withdrawn with it.
 */
export async function createProformaAction(input: unknown, replaces?: unknown) {
  return await runQuoteAction(async (): Promise<ProformaView> => {
    const userId = await requirePermission('quotes:create');
    if (typeof input !== 'object' || input === null) throw new Error('The proforma invoice is empty.');
    if (replaces !== undefined && (typeof replaces !== 'string' || !UUID.test(replaces))) throw new Error('The proforma invoice to replace could not be found.');
    const made = await service().create(userId, input as QuoteInput, replaces);
    revalidatePath(PATH);
    revalidatePath(PROFORMAS);
    return made;
  });
}

/** Staff: withdraws an open proforma invoice that was raised on its own. */
export async function withdrawProformaAction(quoteId: unknown) {
  return await runQuoteAction(async (): Promise<true> => {
    const userId = await requirePermission('quotes:delete');
    if (typeof quoteId !== 'string' || !UUID.test(quoteId)) throw new Error('That proforma invoice could not be found.');
    await service().withdraw(userId, quoteId);
    revalidatePath(PATH);
    revalidatePath(PROFORMAS);
    return true;
  });
}
