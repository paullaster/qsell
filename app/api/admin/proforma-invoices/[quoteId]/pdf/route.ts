import { NextResponse } from 'next/server';
import { canPermission, requirePermission } from '@/server/domains/access-control/guard';
import { PrintRefused } from '@/server/domains/printing/print-log';
import { proformaPrinting } from '@/server/domains/printing/proforma-printing';
import { ProformaService } from '@/server/domains/quotes/proforma-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What the proforma rules say in plain words about why it cannot be given out; anything else stays out of the answer. */
const SAYABLE = /^(This quote|This proforma|A proforma|Add the products|Quote not found|Someone who can)/;

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * GET the proforma invoice of a quote as a PDF. Needs `quotes:read`. `?inline=1` shows it in the browser (for printing); otherwise it
 * downloads. Once the quote has become an order the answer is a refusal in words, never the document.
 */
export async function GET(request: Request, { params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = await params;
  const query = new URL(request.url).searchParams;
  const inline = query.get('inline') === '1';
  let userId: string;
  try {
    userId = await requirePermission('quotes:read');
  } catch {
    return fail('You do not have permission to see proforma invoices.', 403);
  }
  if (!UUID.test(quoteId)) return fail('That quote does not exist.', 404);
  try {
    const printing = await proformaPrinting({ quoteId, channel: inline ? 'print' : 'download', userId });
    const made = await new ProformaService().pdf(userId, quoteId, { mayIssue: await canPermission('quotes:update'), printing });
    return new NextResponse(new Uint8Array(Buffer.from(made.pdfBase64, 'base64')), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${made.filename.replace(/[^A-Za-z0-9._-]+/g, '-')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error: unknown) {
    if (error instanceof PrintRefused) return fail(error.message, 403);
    const text = error instanceof Error ? error.message : '';
    if (SAYABLE.test(text) && text.length < 260) return fail(text, text.startsWith('Quote not found') ? 404 : 409);
    console.error('[proforma] pdf route', error);
    return fail('The proforma invoice could not be prepared. Please try again.', 500);
  }
}
