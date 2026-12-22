import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { INVOICE_STATE, type InvoiceState } from '@/lib/supplier-invoice';
import { INVOICE_SORTS, type InvoiceFilter } from '@/lib/supplier-invoice-register';
import type { InvoiceRow } from './invoice-register';

const stageWords = (state: string): string => (Object.hasOwn(INVOICE_STATE, state) ? INVOICE_STATE[state as InvoiceState].label : state);

export const INVOICE_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type InvoiceFormat = (typeof INVOICE_FORMATS)[number];
export const isInvoiceFormat = (v: unknown): v is InvoiceFormat => typeof v === 'string' && (INVOICE_FORMATS as readonly string[]).includes(v);

const MIME: Record<InvoiceFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The register as one table: a row for each invoice, money as numbers so a spreadsheet adds them. A total is drawn only when every invoice is in one currency. */
export function invoiceTable(rows: readonly InvoiceRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.number ?? '',
    r.vendorInvoiceNo,
    stageWords(r.state),
    r.vendorName,
    r.vendorNumber ?? '',
    r.cuInvoiceNo ?? '',
    r.orderNumber,
    r.invoiceDate,
    r.dueDate ?? '',
    r.currency,
    r.subtotal,
    r.tax,
    r.total,
    r.assignedTo ?? '',
    r.enteredBy ?? '',
    r.pastDue ? 'Past due' : '',
  ]);
  const sum = (i: 10 | 11 | 12) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Supplier invoices',
    columns: [
      { label: 'Our no.', kind: 'text' },
      { label: 'Vendor’s no.', kind: 'text' },
      { label: 'Stage', kind: 'text' },
      { label: 'Vendor', kind: 'text' },
      { label: 'Vendor no.', kind: 'text' },
      { label: 'CU invoice no.', kind: 'text' },
      { label: 'Order', kind: 'text' },
      { label: 'Invoice date', kind: 'date' },
      { label: 'Due date', kind: 'date' },
      { label: 'Currency', kind: 'text' },
      { label: 'Before tax', kind: 'money' },
      { label: 'Tax', kind: 'money' },
      { label: 'Total', kind: 'money' },
      { label: 'Picked up by', kind: 'text' },
      { label: 'Recorded by', kind: 'text' },
      { label: 'Timing', kind: 'text' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', '', '', sum(10), sum(11), sum(12), '', '', ''] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function invoiceFilterWords(f: InvoiceFilter, names: { vendor?: string }): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  parts.push(f.state === '' ? 'still being worked on' : stageWords(f.state).toLowerCase());
  if (names.vendor !== undefined) parts.push(`vendor ${names.vendor}`);
  if (f.currency !== '') parts.push(`in ${f.currency}`);
  if (f.dateFrom !== '' && f.dateTo !== '') parts.push(`dated from ${f.dateFrom} to ${f.dateTo}`);
  else if (f.dateFrom !== '') parts.push(`dated from ${f.dateFrom}`);
  else if (f.dateTo !== '') parts.push(`dated up to ${f.dateTo}`);
  if (f.minTotal !== '') parts.push(`at least ${f.minTotal}`);
  if (f.maxTotal !== '') parts.push(`at most ${f.maxTotal}`);
  if (f.mine) parts.push('picked up by the person downloading');
  if (f.recorded) parts.push('recorded by staff');
  return `Supplier invoices ${parts.join(', ')}`;
}

export async function buildInvoiceFile(
  rows: readonly InvoiceRow[],
  format: InvoiceFormat,
  input: { company: string; filter: InvoiceFilter; names: { vendor?: string }; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = invoiceTable(rows);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Supplier invoices',
    question: `${invoiceFilterWords(input.filter, input.names)}, ${INVOICE_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Supplier invoice register 1',
    printedAt: input.printedAt,
  };
  let content: Buffer;
  if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
  else if (format === 'xlsx') content = buildXlsx(table, facts);
  else content = await buildPdf(table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'supplier-invoices', now: input.now, timeZone: input.timeZone, extension: format }) };
}
