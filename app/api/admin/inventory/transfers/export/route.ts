import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readTransferFilter } from '@/lib/transfer-register';
import { buildTransferFile, isTransferFormat } from '@/server/domains/stock/transfer-export';
import { exportTransfers, TRANSFER_EXPORT_MAX } from '@/server/domains/stock/transfer-register';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** GET the stock transfers a filter matches as a file. Needs the right to read stock and to export; the filter is read again here, never trusted. */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('stock:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download transfers.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isTransferFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readTransferFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const timeZone = businessTimeZone();
    const now = new Date();
    const rows = await exportTransfers(drizzleDb, company.id, filter, userId, timeZone, now);
    if (rows === null) return fail(`That is more than ${TRANSFER_EXPORT_MAX.toLocaleString('en-KE')} transfers. Narrow the list and download again.`, 413);
    const file = await buildTransferFile(rows, format, { company: company.tradingName, filter, now, timeZone, printedAt: formatBusinessTime(now) });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[transfers] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
