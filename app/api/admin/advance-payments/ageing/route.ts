import { NextResponse } from 'next/server';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readAgeingFilter } from '@/lib/advance-payment';
import { buildAgeingFile, isAdvanceFormat } from '@/server/domains/finance/advances/advance-export';
import { businessDate, businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** GET what is still out on advances, by holder and age, as a file: `/api/admin/advance-payments/ageing?format=csv|xlsx|pdf&kind=&asOf=`. */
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
  const filter = readAgeingFilter(Object.fromEntries(query.entries()), businessDate());
  try {
    const c = getContainer();
    const company = await c.companySettings.ensureSeeded();
    const lines = await c.advanceDocs.ageing(company.id, filter);
    const now = new Date();
    const file = await buildAgeingFile(lines, format, { company: company.tradingName, filter, now, timeZone: businessTimeZone(), printedAt: formatBusinessTime(now) });
    return new NextResponse(new Uint8Array(file.content), { status: 200, headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[advance payments] ageing', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
