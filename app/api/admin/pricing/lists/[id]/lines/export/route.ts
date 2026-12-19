import { NextResponse } from 'next/server';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission, requireStaff } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { readPriceLineFilter } from '@/lib/price-line-register';
import { buildPriceLineFile, isPriceLineFormat } from '@/server/domains/pricing/price-line-export';
import { exportPriceLines, PRICE_LINE_EXPORT_MAX } from '@/server/domains/pricing/price-line-register';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** GET the prices of one list that a filter matches, as a file. Needs the right to read prices and to export; the filter is read again here, never trusted. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission('pricing:read')) || !(await canPermission('reports:export'))) return fail('You do not have the right to download prices.', 403);
  if (!UUID.test(id)) return fail('That price list could not be found.', 404);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isPriceLineFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readPriceLineFilter(Object.fromEntries(query.entries()));
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const list = await getContainer().pricingConfig.getList(company.id, id).catch(() => null);
    if (list === null) return fail('That price list could not be found.', 404);
    const rows = await exportPriceLines(drizzleDb, id, filter);
    if (rows === null) return fail(`That is more than ${PRICE_LINE_EXPORT_MAX.toLocaleString('en-KE')} prices. Narrow the list and download again.`, 413);
    const now = new Date();
    const timeZone = businessTimeZone();
    const file = await buildPriceLineFile(rows, format, { company: company.tradingName, list: { name: list.name, currency: list.currency, taxInclusive: list.taxInclusive }, filter, now, timeZone, printedAt: formatBusinessTime(now) });
    return new NextResponse(new Uint8Array(file.content), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${file.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[price lines] export', error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
