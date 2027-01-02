import { NextResponse } from 'next/server';
import { canPermission, requireStaff, type PermissionKey } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { businessTimeZone, formatBusinessTime } from '@/server/kernel/numbering/business-date';
import { readRegisterFilter, registerWords, type RegisterFilter, type RegisterSpec } from '@/lib/list-register';
import { REGISTER_EXPORT_MAX } from './register';

const FORMATS = ['csv', 'xlsx', 'pdf'] as const;
type Format = (typeof FORMATS)[number];
const isFormat = (v: unknown): v is Format => typeof v === 'string' && (FORMATS as readonly string[]).includes(v);
const MIME: Record<Format, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/**
 * The download behind a register's CSV, Excel and PDF links. The person must be signed-in staff with the right to read the register and to
 * export; the filter is read again here (never trusted), and a list too long for one file is refused in words, not cut.
 */
export async function downloadRegister<Row>(
  request: Request,
  opts: {
    spec: RegisterSpec;
    read: PermissionKey;
    /** "branches": named in a refusal and used in the file's name. */
    plural: string;
    /** The heading of the file, for example "Branches". */
    title: string;
    load: (companyId: string, filter: RegisterFilter) => Promise<Row[] | null>;
    table: (rows: readonly Row[]) => ExportTable;
  },
): Promise<NextResponse> {
  try {
    await requireStaff();
  } catch {
    return fail('Please sign in again.', 401);
  }
  if (!(await canPermission(opts.read)) || !(await canPermission('reports:export'))) return fail(`You do not have the right to download ${opts.plural}.`, 403);
  const query = new URL(request.url).searchParams;
  const format = query.get('format');
  if (!isFormat(format)) return fail('Choose CSV, Excel or PDF.', 400);
  const filter = readRegisterFilter(Object.fromEntries(query.entries()), opts.spec);
  try {
    const company = await getContainer().companySettings.ensureSeeded();
    const rows = await opts.load(company.id, filter);
    if (rows === null) return fail(`That is more than ${REGISTER_EXPORT_MAX.toLocaleString('en')} ${opts.plural}. Narrow the list and download again.`, 413);
    const now = new Date();
    const table = opts.table(rows);
    const facts: ExportFacts = {
      companyName: company.tradingName,
      reportTitle: opts.title,
      question: `${registerWords(filter, opts.spec, `All ${opts.plural}`)}, ${(opts.spec.sorts[filter.sort] ?? '').toLowerCase()}`,
      asOf: now.toISOString(),
      scope: '',
      definitionsVersion: `${opts.title} register 1`,
      printedAt: formatBusinessTime(now),
    };
    let content: Buffer;
    if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
    else if (format === 'xlsx') content = buildXlsx(table, facts);
    else content = await buildPdf(table, facts);
    const fileName = exportFileName({ business: company.tradingName, report: opts.plural.replace(/\s+/g, '-'), now, timeZone: businessTimeZone(), extension: format });
    return new NextResponse(new Uint8Array(content), {
      status: 200,
      headers: {
        'Content-Type': MIME[format],
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error(`[${opts.plural}] export`, error);
    return fail('The file could not be made. Please try again.', 500);
  }
}
