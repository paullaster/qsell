import { NextResponse } from 'next/server';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { VENDOR_BLOCK, VENDOR_STATUS } from '@/lib/vendor-forms';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPORT_MAX = 20000;
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
const cell = (value: string | null): string => {
  // A spreadsheet runs what starts with = + - @ as a formula, so such text is written with a leading quote.
  const text = value ?? '';
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** GET the vendors a search and view match as a CSV file. The filter is read again here, never trusted. */
export async function GET(request: Request) {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('vendors:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download vendors.', 403);
  const query = new URL(request.url).searchParams;
  if (query.get('format') !== 'csv') return fail('Choose CSV.', 400);
  try {
    const container = getContainer();
    const company = await container.companySettings.ensureSeeded();
    const status = query.get('status') ?? '';
    const rows = await container.vendors.exportRows(company.id, { q: (query.get('q') ?? '').slice(0, 100), ...(status === '' ? {} : { status }), ...(query.get('view') === 'blocked' ? { blocked: true } : {}) }, EXPORT_MAX);
    if (rows === null) return fail(`That is more than ${EXPORT_MAX.toLocaleString('en')} vendors. Narrow the list and download again.`, 413);
    const head = ['Vendor', 'Trading name', 'Number', 'Email', 'Phone', 'Status', 'Blocked'];
    const lines = rows.map((v) => [v.legalName, v.tradingName, v.number, v.email, v.phone, VENDOR_STATUS[v.status]?.label ?? v.status, v.block === 'none' ? '' : (VENDOR_BLOCK[v.block] ?? v.block)].map(cell).join(','));
    return new NextResponse(`\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`, {
      status: 200,
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="vendors.csv"', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[vendors] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
