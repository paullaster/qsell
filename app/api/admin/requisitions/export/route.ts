import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readReqFilter } from '@/lib/requisition-register';
import { buildRequisitionFile, isReqFormat } from '@/server/domains/vendors/requisition-export';
import { exportRequisitions, REQ_EXPORT_MAX } from '@/server/domains/vendors/requisition-register';
import {
  businessDate,
  businessTimeZone,
  formatBusinessTime,
} from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** GET the purchase requisitions a filter matches as a file. Needs the right to read requisitions and to export; the filter is read again here, never trusted. */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('requisitions:read')) || !(await canPermission('reports:export')))
    return fail('You do not have the right to download requisitions.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isReqFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readReqFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const rows = await exportRequisitions(drizzleDb, company.id, filter, userId, businessDate());
    if (rows === null)
      return fail(
        `That is more than ${REQ_EXPORT_MAX.toLocaleString('en-KE')} requisitions. Narrow the list and download again.`,
        413,
      );
    const now = new Date();
    const file = await buildRequisitionFile(rows, format, {
      company: company.tradingName,
      filter,
      now,
      timeZone: businessTimeZone(),
      printedAt: formatBusinessTime(now),
    });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('[requisitions] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
