import { NextResponse } from 'next/server';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readAdvanceFilter } from '@/lib/advance-payment';
import { buildAdvanceFile, isAdvanceFormat } from '@/server/domains/finance/advances/advance-export';
import { ADVANCE_EXPORT_MAX } from '@/server/domains/finance/advances/advance-service';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * GET the advance payments a filter matches as a file: `/api/admin/advance-payments/export?format=csv|xlsx|pdf&<the list's filter>`.
 * Signed-in staff who may read advance payments and export; the filter is read again here, never trusted, and a list too long for
 * one file is refused in words, not cut.
 */
export async function GET(request: Request) {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('advance_payments:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download advance payments.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isAdvanceFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readAdvanceFilter(Object.fromEntries(query.entries()));
  try {
    const c = getContainer();
    const company = await c.companySettings.ensureSeeded();
    const rows = await c.advanceDocs.exportRows(company.id, filter);
    if (rows === null) return fail(`That is more than ${ADVANCE_EXPORT_MAX.toLocaleString('en-KE')} advance payments. Narrow the list (a date range or a kind) and download again.`, 413);
    const now = new Date();
    const file = await buildAdvanceFile(rows, format, { company: company.tradingName, filter, now, timeZone: businessTimeZone(), printedAt: formatBusinessTime(now) });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[advance payments] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
