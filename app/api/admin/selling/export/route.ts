import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { branches, customers } from '@/server/db/drizzle/schema';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { getContainer } from '@/server/di/container';
import { forKind, isSellingKind, readSellingFilter } from '@/lib/selling-register';
import { buildSellingFile, isSellingFormat } from '@/server/domains/selling/selling-export';
import { SELLING_EXPORT_MAX, exportInvoices, exportOrders } from '@/server/domains/selling/selling-register';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
const READ: Record<string, PermissionKey> = { sales_order: 'sales_orders:read', credit_sale: 'credit_sales:read', sales_invoice: 'sales_invoices:read' };

/**
 * GET what a register's filter matches as a file: `/api/admin/selling/export?kind=sales_order|credit_sale|sales_invoice&format=csv|xlsx|pdf&<the
 * register's filter>`. The person must be signed-in staff with the right to read that register and to download; the filter is read again
 * here (never trusted), and a list too long for one file is refused in words, not cut.
 */
export async function GET(request: Request) {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  const query = new URL(request.url).searchParams;
  const kind = query.get('kind');
  const format = query.get('format');
  if (!isSellingKind(kind)) return fail('Choose the list to download.', 400);
  if (!isSellingFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const permission = READ[kind];
  if (permission === undefined || !(await canPermission(permission)) || !(await canPermission('reports:export'))) return fail('You do not have the right to download this list.', 403);
  const filter = forKind(readSellingFilter(Object.fromEntries(query.entries())), kind);
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const zone = businessTimeZone();
    const data = kind === 'sales_invoice' ? { invoices: await exportInvoices(drizzleDb, filter, zone) } : { orders: await exportOrders(drizzleDb, kind, filter, zone) };
    const rows = 'invoices' in data ? data.invoices : data.orders;
    if (rows === null) return fail(`That is more than ${SELLING_EXPORT_MAX.toLocaleString('en-KE')} rows. Narrow the list (a date range or a customer) and download again.`, 413);
    const nameOf = async (id: string, table: typeof customers | typeof branches): Promise<string | undefined> => {
      if (id === '') return undefined;
      const [row] = await drizzleDb.select({ name: table === customers ? customers.name : branches.name }).from(table).where(eq(table.id, id)).limit(1);
      return row?.name;
    };
    const [customer, branch] = await Promise.all([nameOf(filter.customerId, customers), nameOf(filter.branchId, branches)]);
    const now = new Date();
    const file = await buildSellingFile(kind, 'invoices' in data ? { invoices: data.invoices ?? [] } : { orders: data.orders ?? [] }, format, {
      company: company.tradingName,
      filter,
      names: { ...(customer === undefined ? {} : { customer }), ...(branch === undefined ? {} : { branch }) },
      now,
      timeZone: zone,
      printedAt: formatBusinessTime(now),
    });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[selling register] export', kind, error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
