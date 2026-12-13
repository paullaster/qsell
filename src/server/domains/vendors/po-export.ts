import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { PO_STATUS } from '@/lib/purchase-order';
import { PO_SORTS, type PoFilter } from '@/lib/po-register';
import type { PoRow } from './po-register';

export const PO_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type PoFormat = (typeof PO_FORMATS)[number];
export const isPoFormat = (v: unknown): v is PoFormat =>
  typeof v === 'string' && (PO_FORMATS as readonly string[]).includes(v);

const MIME: Record<PoFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The register as one table: a row for each order, money as numbers so a spreadsheet adds them. A total is drawn only when every order is in one currency. */
export function poTable(rows: readonly PoRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.number ?? 'Draft',
    PO_STATUS[r.status]?.label ?? r.status,
    r.vendorName,
    r.vendorNumber ?? '',
    r.category,
    r.branch ?? '',
    r.buyer ?? '',
    r.orderDate,
    r.expectedDate ?? '',
    r.currency,
    r.subtotal,
    r.tax,
    r.total,
    r.receivedPercent,
    r.late ? 'Late' : '',
  ]);
  const sum = (i: 10 | 11 | 12) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Purchase orders',
    columns: [
      { label: 'Order no.', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Vendor', kind: 'text' },
      { label: 'Vendor no.', kind: 'text' },
      { label: 'Category', kind: 'text' },
      { label: 'Branch', kind: 'text' },
      { label: 'Buyer', kind: 'text' },
      { label: 'Order date', kind: 'date' },
      { label: 'Expected date', kind: 'date' },
      { label: 'Currency', kind: 'text' },
      { label: 'Before tax', kind: 'money' },
      { label: 'Tax', kind: 'money' },
      { label: 'Total', kind: 'money' },
      { label: 'Received %', kind: 'percent' },
      { label: 'Timing', kind: 'text' },
    ],
    rows: body,
    ...(one && body.length > 0
      ? {
          totals: [
            'Total',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            sum(10),
            sum(11),
            sum(12),
            null,
            '',
          ] as ExportCell[],
        }
      : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function poFilterWords(
  f: PoFilter,
  names: { vendor?: string; category?: string; branch?: string },
): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  if (f.status !== '') parts.push(`status ${PO_STATUS[f.status]?.label ?? f.status}`);
  if (names.vendor !== undefined) parts.push(`vendor ${names.vendor}`);
  if (names.category !== undefined) parts.push(`category ${names.category}`);
  if (names.branch !== undefined) parts.push(`branch ${names.branch}`);
  if (f.currency !== '') parts.push(`in ${f.currency}`);
  if (f.orderFrom !== '' || f.orderTo !== '')
    parts.push(
      `ordered ${f.orderFrom === '' ? 'up to' : `from ${f.orderFrom}`}${f.orderTo === '' ? '' : f.orderFrom === '' ? ` ${f.orderTo}` : ` to ${f.orderTo}`}`,
    );
  if (f.expectedFrom !== '' || f.expectedTo !== '')
    parts.push(
      `expected ${f.expectedFrom === '' ? 'up to' : `from ${f.expectedFrom}`}${f.expectedTo === '' ? '' : f.expectedFrom === '' ? ` ${f.expectedTo}` : ` to ${f.expectedTo}`}`,
    );
  if (f.minTotal !== '') parts.push(`at least ${f.minTotal}`);
  if (f.maxTotal !== '') parts.push(`at most ${f.maxTotal}`);
  if (f.openOnly) parts.push('still open');
  if (f.lateOnly) parts.push('late');
  if (f.mine) parts.push('written by the person downloading');
  return parts.length === 0 ? 'All purchase orders' : `Purchase orders ${parts.join(', ')}`;
}

export async function buildPoFile(
  rows: readonly PoRow[],
  format: PoFormat,
  input: {
    company: string;
    filter: PoFilter;
    names: { vendor?: string; category?: string; branch?: string };
    now: Date;
    timeZone: string;
    printedAt: string;
  },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = poTable(rows);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Purchase orders',
    question: `${poFilterWords(input.filter, input.names)}, ${PO_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Purchase order register 1',
    printedAt: input.printedAt,
  };
  const content =
    format === 'csv'
      ? Buffer.from(buildCsv(table, facts), 'utf8')
      : format === 'xlsx'
        ? buildXlsx(table, facts)
        : await buildPdf(table, facts);
  return {
    content,
    mime: MIME[format],
    fileName: exportFileName({
      business: input.company,
      report: 'purchase-orders',
      now: input.now,
      timeZone: input.timeZone,
      extension: format,
    }),
  };
}
