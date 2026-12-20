import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { users } from '@/server/db/drizzle/schema';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readFloatFilter } from '@/lib/petty-float-register';
import { buildFloatFile, isFloatFormat } from '@/server/domains/petty-cash/float-export';
import { exportFloats, FLOAT_EXPORT_MAX } from '@/server/domains/petty-cash/float-register';
import { businessDate, businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * GET the petty cash floats a filter matches as a file: `/api/admin/petty-cash/floats/export?format=csv|xlsx|pdf&<the register's filter>`.
 * The person must be signed-in staff with the right to read petty cash and to export; the filter is read again here (never trusted),
 * and a list too long for one file is refused in words, not cut.
 */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('petty_cash:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download petty cash floats.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isFloatFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readFloatFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const rows = await exportFloats(drizzleDb, company.id, filter, userId, businessDate());
    if (rows === null) return fail(`That is more than ${FLOAT_EXPORT_MAX.toLocaleString('en-KE')} floats. Narrow the list and download again.`, 413);
    const [custodian] = filter.custodianId === '' ? [] : await drizzleDb.select({ name: users.name }).from(users).where(eq(users.id, filter.custodianId)).limit(1);
    const now = new Date();
    const file = await buildFloatFile(rows, format, {
      company: company.tradingName,
      filter,
      names: custodian === undefined ? {} : { custodian: custodian.name },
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
    console.error('[petty cash] float export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
