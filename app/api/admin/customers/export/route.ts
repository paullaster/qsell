import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { customerGroups, customerProfiles } from '@/server/db/drizzle/schema';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readCustomerFilter } from '@/lib/customer-register';
import { buildCustomerFile, isCustomerFormat } from '@/server/domains/customers/customer-export';
import { CUSTOMER_EXPORT_MAX, exportCustomers } from '@/server/domains/customers/customer-register';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * GET the customers a filter matches as a file: `/api/admin/customers/export?format=csv|xlsx|pdf&<the list's filter>`. The person must be
 * signed-in staff with the right to read and to export customers; the filter is read again here (never trusted), and a list too long for one
 * file is refused in words, not cut.
 */
export async function GET(request: Request) {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('customers:read')) || !(await canPermission('customers:export'))) return fail('You do not have the right to download customers.', 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isCustomerFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readCustomerFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const zone = businessTimeZone();
    const rows = await exportCustomers(drizzleDb, company.id, filter, zone);
    if (rows === null) return fail(`That is more than ${CUSTOMER_EXPORT_MAX.toLocaleString('en-KE')} customers. Narrow the list (a profile, a group or a date range) and download again.`, 413);
    const [profile] = filter.profileId === '' ? [] : await drizzleDb.select({ name: customerProfiles.name }).from(customerProfiles).where(and(eq(customerProfiles.companyId, company.id), eq(customerProfiles.id, filter.profileId))).limit(1);
    const [group] = filter.groupId === '' ? [] : await drizzleDb.select({ name: customerGroups.name }).from(customerGroups).where(and(eq(customerGroups.companyId, company.id), eq(customerGroups.id, filter.groupId))).limit(1);
    const now = new Date();
    const file = await buildCustomerFile(rows, format, {
      company: company.tradingName,
      filter,
      names: { ...(profile === undefined ? {} : { profile: profile.name }), ...(group === undefined ? {} : { group: group.name }) },
      now,
      timeZone: zone,
      printedAt: formatBusinessTime(now),
    });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[customers] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
