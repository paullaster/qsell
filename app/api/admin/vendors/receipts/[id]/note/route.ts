import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { stockLocations } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { buildGoodsReceivedNote, goodsReceivedNoteFileName } from '@/server/domains/vendors/rgn-document';
import { renderGoodsReceivedNotePdf } from '@/server/adapters/pdf/pdfkit-goods-received-note.adapter';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });

/** GET the goods received note of a posted note, as a PDF. Needs `rgn:read`; a note of another company is not found. `?inline=1` shows it in the browser. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const inline = new URL(request.url).searchParams.get('inline') === '1';
  const result = await run('rgn:read', { surface: 'rgn/print', action: 'view' }, async (ctx) => {
    if (!UUID.test(id)) throw new FinanceError('NOT_FOUND', 'That note could not be found.');
    const c = getContainer();
    const found = await c.rgns.get(ctx.companyId, id);
    if (found === null || found.rgn.number === null || (found.rgn.status !== 'posted' && found.rgn.status !== 'reversed')) throw new FinanceError('NOT_FOUND', 'That note could not be found, or it is not posted yet.');
    const reasons = new Map((await c.rgns.reasons(ctx.companyId, { stopped: true })).map((r) => [r.code, r.name]));
    const [place] = found.rgn.locationId === null ? [] : await drizzleDb.select({ code: stockLocations.code, name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.id, found.rgn.locationId)).limit(1);
    const charges = await c.rgns.charges(ctx.companyId, id);
    const note = buildGoodsReceivedNote(
      {
        number: found.rgn.number,
        receivedDate: found.rgn.receivedDate,
        deliveryNoteNo: found.rgn.deliveryNoteNo,
        orderNumber: found.poNumber,
        vendorName: found.vendorName,
        vehicle: found.rgn.vehicle,
        place: place === undefined ? null : `${place.code} · ${place.name}`,
        notes: found.rgn.notes,
        lines: found.lines.map((x) => ({ description: x.description, unit: x.unit, delivered: x.l.delivered, accepted: x.l.accepted, rejected: x.l.rejected, rejectReason: x.l.rejectReason, held: x.l.heldQuantity, lotCode: x.l.lotCode, lotExpiresOn: x.l.lotExpiresOn })),
        charges: charges.made.map((m) => ({ kind: m.kind, reference: m.reference, amount: m.amount })),
      },
      await c.companySettings.getProfile(),
      (code) => reasons.get(code) ?? null,
    );
    return { fileName: goodsReceivedNoteFileName(found.rgn.number), pdf: await renderGoodsReceivedNotePdf(note) };
  });
  if (!result.ok) {
    let status = result.code === 'NOT_FOUND' ? 404 : 400;
    if (result.forbidden === true) status = 403;
    return fail(status, result.error);
  }
  return new NextResponse(new Uint8Array(result.data.pdf), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${result.data.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } });
}
