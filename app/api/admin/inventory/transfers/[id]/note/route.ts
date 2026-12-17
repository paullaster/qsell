import { NextResponse } from 'next/server';
import { inArray } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { products } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { copiesFrom, issuePrintouts, PrintRefused } from '@/server/domains/printing/issue';
import { runStock, idOf } from '@/server/domains/stock/action-support';
import { stockTransferAction } from '@/server/domains/stock/transfer-actions';
import { StockError } from '@/server/domains/stock/errors';
import { buildTransferNote, transferNoteFileName } from '@/server/domains/stock/transfer-note';
import { renderTransferNotePdf } from '@/server/adapters/pdf/pdfkit-transfer-note.adapter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET the note of a stock transfer, as a PDF. Needs `stock:read`; the company is set on the server, so a transfer of another company
 * is simply not found. A cancelled draft that never left still prints, marked cancelled. `?inline=1` shows it in the browser (to
 * print); otherwise it downloads.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const inline = query.get('inline') === '1';
  const result = await runStock('stock:read', async (ctx) => {
    const transferId = idOf(id, 'transfer');
    const detail = await stockTransferAction(transferId, { allLines: true });
    if (!detail.ok) throw new StockError(detail.error, 'NOT_FOUND');
    const t = detail.data;
    const skus = await drizzleDb.select({ id: products.id, sku: products.sku }).from(products).where(inArray(products.id, t.lines.map((l) => l.productId)));
    const skuOf = new Map(skus.map((p) => [p.id, p.sku]));
    const sentStep = t.steps.find((s) => s.what === 'Sent');
    const lastReceived = [...t.steps].reverse().find((s) => s.what === 'Received');
    const note = buildTransferNote(
      {
        number: t.number,
        state: t.state,
        from: { code: t.fromLocation.code, name: t.fromLocation.name },
        to: { code: t.toLocation.code, name: t.toLocation.name },
        note: t.note,
        cancelReason: t.cancelReason,
        createdAt: t.createdAt,
        shippedAt: sentStep?.at ?? null,
        lastReceivedAt: lastReceived?.at ?? null,
        preparedBy: t.steps.find((s) => s.what === 'Created')?.by ?? null,
        sentBy: sentStep?.by ?? null,
        receivedBy: lastReceived?.by ?? null,
        lines: t.lines.map((l) => ({ sku: skuOf.get(l.productId) ?? '', name: l.productName, unit: l.unit, entered: l.entered, quantity: l.quantity, shipped: l.shippedQuantity, received: l.receivedQuantity, writtenOff: l.writtenOffQuantity, returned: l.returnedQuantity })),
      },
      await getContainer().companySettings.getProfile(),
      new Date().toISOString().slice(0, 10),
    );
    try {
      const issued = await issuePrintouts({ companyId: ctx.companyId, userId: ctx.userId, kind: 'stock_transfer', documentId: transferId, documentNumber: t.number, channel: inline ? 'print' : 'download', copies: copiesFrom(query.get('copies')) });
      return { fileName: transferNoteFileName(t.number), pdf: await renderTransferNotePdf(note, issued.options) };
    } catch (error: unknown) {
      if (error instanceof PrintRefused) throw new StockError(error.message, 'NOT_ALLOWED');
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
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${result.data.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
  });
}
