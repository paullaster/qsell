import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { vendors } from '@/server/db/drizzle/schema';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readInvoiceFilter } from '@/lib/supplier-invoice-register';
import { buildInvoiceFile, isInvoiceFormat } from '@/server/domains/vendors/invoice-export';
import { exportSupplierInvoices, INVOICE_EXPORT_MAX } from '@/server/domains/vendors/invoice-register';
import { businessDate, businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * GET the supplier invoices a filter matches as a file: `/api/admin/supplier-invoices/export?format=csv|xlsx|pdf&<the register's filter>`.
 * The person must be signed-in staff with the right to read supplier invoices and to export; the filter is read again here (never trusted),
 * and a list too long for one file is refused in words, not cut.
 */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('supplier_invoices:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download supplier invoices.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isInvoiceFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readInvoiceFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const rows = await exportSupplierInvoices(drizzleDb, company.id, filter, userId, businessDate());
    if (rows === null) return fail(`That is more than ${INVOICE_EXPORT_MAX.toLocaleString('en-KE')} invoices. Narrow the list (a date range or a vendor) and download again.`, 413);
    const [named] = filter.vendorId === '' ? [] : await drizzleDb.select({ name: vendors.legalName }).from(vendors).where(eq(vendors.id, filter.vendorId)).limit(1);
    const now = new Date();
    const file = await buildInvoiceFile(rows, format, { company: company.tradingName, filter, names: named === undefined ? {} : { vendor: named.name }, now, timeZone: businessTimeZone(), printedAt: formatBusinessTime(now) });
    return new NextResponse(new Uint8Array(file.content), { status: 200, headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[supplier invoices] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
