import { NextResponse } from 'next/server';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { renderDocumentPdf } from '@/server/adapters/pdf/pdfkit-document.adapter';
import { creditNoteModel } from '@/server/domains/printing/credit-note-print';
import { copiesFrom, issuePrintouts, PrintRefused } from '@/server/domains/printing/issue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET the PDF of a credit note of this company. Needs `credit_notes:create` (the permission of the credit note screens). The first
 * printout is the original; each later one is a copy, as the printing settings for credit notes say. `?inline=1` is for printing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const inline = query.get('inline') === '1';
  const result = await run('credit_notes:create', { surface: 'finance/credit-notes', action: inline ? 'print_pdf' : 'download_pdf' }, async (ctx, userId) => {
    if (!UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That credit note does not exist.');
    const container = getContainer();
    const found = await container.creditNotes.forPrint(ctx.companyId, id);
    if (found === null) throw new FinanceError('NOT_FOUND', 'That credit note does not exist.');
    const model = creditNoteModel(found, await container.companySettings.getProfile());
    try {
      const issued = await issuePrintouts({ companyId: ctx.companyId, userId, kind: 'credit_note', documentId: id, documentNumber: found.note.creditNoteNo, channel: inline ? 'print' : 'download', copies: copiesFrom(query.get('copies')) });
      return { fileName: `Credit-note-${found.note.creditNoteNo.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`, pdf: await renderDocumentPdf(model, issued.options, `Credit note ${found.note.creditNoteNo}`) };
    } catch (error: unknown) {
      if (error instanceof PrintRefused) throw new FinanceError('NOT_ALLOWED', error.message);
      throw error;
    }
  });
  if (!result.ok) {
    let status = result.code === 'NOT_FOUND' ? 404 : 400;
    if (result.forbidden === true) status = 403;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
  return new NextResponse(new Uint8Array(result.data.pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${result.data.fileName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
