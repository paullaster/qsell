import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readVoucherFilter } from '@/lib/vendor-payment';
import { buildVoucherFile, isVoucherFormat } from '@/server/domains/vendors/payment-export';
import { exportVouchers, VOUCHER_EXPORT_MAX } from '@/server/domains/vendors/payment-register';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * GET the payment vouchers a filter matches as a file: `/api/admin/payment-vouchers/export?format=csv|xlsx|pdf&<the list's filter>`.
 * Signed-in staff who may read payment vouchers and export; the filter is read again here, never trusted, and a list too long for
 * one file is refused in words, not cut.
 */
export async function GET(request: Request) {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('payment_vouchers:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download payment vouchers.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isVoucherFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readVoucherFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const rows = await exportVouchers(drizzleDb, company.id, filter);
    if (rows === null) return fail(`That is more than ${VOUCHER_EXPORT_MAX.toLocaleString('en-KE')} payment vouchers. Narrow the list (a date range or a kind) and download again.`, 413);
    const now = new Date();
    const file = await buildVoucherFile(rows, format, { company: company.tradingName, filter, now, timeZone: businessTimeZone(), printedAt: formatBusinessTime(now) });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[payment vouchers] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
