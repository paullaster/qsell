import { NextResponse } from 'next/server';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET one file kept with a received goods note. Needs `rgn:read`; the file must belong to that note of this company. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await params;
  const result = await run('rgn:read', { surface: 'rgn/files', action: 'open' }, async (ctx) => {
    if (!UUID.test(id) || !UUID.test(fileId)) throw new FinanceError('NOT_FOUND', 'That file does not exist.');
    const file = await getContainer().rgns.readAttachment(ctx.companyId, id, fileId);
    if (file === null) throw new FinanceError('NOT_FOUND', 'That file does not exist.');
    return file;
  });
  if (!result.ok) {
    let status = result.code === 'NOT_FOUND' ? 404 : 400;
    if (result.forbidden === true) status = 403;
    return NextResponse.json({ ok: false, error: result.error }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
  const { data, mime, fileName } = result.data;
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': mime,
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Content-Length': String(data.length),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, no-store',
    },
  });
}
