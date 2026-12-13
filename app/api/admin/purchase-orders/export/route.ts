import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { branches, procurementCategories, vendors } from '@/server/db/drizzle/schema';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readPoFilter } from '@/lib/po-register';
import { buildPoFile, isPoFormat } from '@/server/domains/vendors/po-export';
import { exportPurchaseOrders, PO_EXPORT_MAX } from '@/server/domains/vendors/po-register';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * GET the purchase orders a filter matches as a file: `/api/admin/purchase-orders/export?format=csv|xlsx|pdf&<the register's filter>`.
 * The person must be signed-in staff with the right to read purchase orders and to export; the filter is read again here (never trusted),
 * and a list too long for one file is refused in words, not cut.
 */
export async function GET(request: Request) {
  let userId: string;
  try {
    userId = await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('purchase_orders:read')) || !(await canPermission('reports:export')))
    return fail('You do not have the right to download purchase orders.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isPoFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readPoFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const rows = await exportPurchaseOrders(drizzleDb, company.id, filter, userId, businessDate());
    if (rows === null)
      return fail(
        `That is more than ${PO_EXPORT_MAX.toLocaleString('en-KE')} orders. Narrow the list (a date range or a vendor) and download again.`,
        413,
      );
    const nameOf = async (
      id: string,
      table: typeof vendors | typeof procurementCategories | typeof branches,
    ): Promise<string | undefined> => {
      if (id === '') return undefined;
      const [row] = await drizzleDb
        .select({
          name:
            table === vendors
              ? vendors.legalName
              : table === branches
                ? branches.name
                : procurementCategories.name,
        })
        .from(table)
        .where(eq(table.id, id))
        .limit(1);
      return row?.name;
    };
    const [vendor, category, branch] = await Promise.all([
      nameOf(filter.vendorId, vendors),
      nameOf(filter.categoryId, procurementCategories),
      nameOf(filter.branchId, branches),
    ]);
    const now = new Date();
    const file = await buildPoFile(rows, format, {
      company: company.tradingName,
      filter,
      names: {
        ...(vendor === undefined ? {} : { vendor }),
        ...(category === undefined ? {} : { category }),
        ...(branch === undefined ? {} : { branch }),
      },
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
    console.error('[purchase orders] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
