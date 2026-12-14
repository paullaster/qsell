import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { REGISTER_WORDS, SELLING_SORTS, type SellingFilter, type SellingRegisterKind } from '@/lib/selling-register';
import { INVOICE_KIND_WORDS, PAYMENT_WORDS, SIGNING_WORDS } from './domain/invoice-status';
import type { OrderRegisterRow } from './selling-register';
import type { SalesInvoiceRow } from './sales-invoice-service';

export const SELLING_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type SellingFormat = (typeof SELLING_FORMATS)[number];
export const isSellingFormat = (v: unknown): v is SellingFormat => typeof v === 'string' && (SELLING_FORMATS as readonly string[]).includes(v);

const MIME: Record<SellingFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** A range of days in words: "from 2026-01-01 to 2026-01-31", "from 2026-01-01" or "up to 2026-01-31". */
function dayRange(from: string, to: string): string {
  if (from !== '' && to !== '') return `from ${from} to ${to}`;
  return from === '' ? `up to ${to}` : `from ${from}`;
}

const words = (s: string): string => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** The orders as one table: a row for each, money as numbers so a spreadsheet adds them. A total is drawn only when every row is in one currency. */
export function orderTable(rows: readonly OrderRegisterRow[], title: string): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.orderNumber,
    r.createdAt.slice(0, 10),
    r.customerName,
    r.branch ?? '',
    words(r.status),
    words(r.paymentStatus),
    r.approvalStatus === 'pending' ? 'Waiting for approval' : '',
    r.invoiceNumber ?? '',
    r.currency,
    r.total,
  ]);
  return {
    title,
    columns: [
      { label: 'Order no.', kind: 'text' },
      { label: 'Date', kind: 'date' },
      { label: 'Customer', kind: 'text' },
      { label: 'Branch', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Payment', kind: 'text' },
      { label: 'Approval', kind: 'text' },
      { label: 'Invoice no.', kind: 'text' },
      { label: 'Currency', kind: 'text' },
      { label: 'Total', kind: 'money' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', '', body.reduce((n, row) => n + Number(row[9] ?? 0), 0)] as ExportCell[] } : {}),
  };
}

export function invoiceTable(rows: readonly SalesInvoiceRow[], title: string): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.invoiceNumber,
    INVOICE_KIND_WORDS[r.kind] ?? r.kind,
    r.createdAt.slice(0, 10),
    r.customerName,
    r.orderNumber,
    SIGNING_WORDS[r.signing].label,
    PAYMENT_WORDS[r.payment].label,
    r.currency,
    r.total,
    r.credited,
  ]);
  return {
    title,
    columns: [
      { label: 'Invoice no.', kind: 'text' },
      { label: 'Kind', kind: 'text' },
      { label: 'Date', kind: 'date' },
      { label: 'Customer', kind: 'text' },
      { label: 'Order no.', kind: 'text' },
      { label: 'KRA signing', kind: 'text' },
      { label: 'Payment', kind: 'text' },
      { label: 'Currency', kind: 'text' },
      { label: 'Total', kind: 'money' },
      { label: 'Credited', kind: 'money' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', body.reduce((n, row) => n + Number(row[8] ?? 0), 0), body.reduce((n, row) => n + Number(row[9] ?? 0), 0)] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function sellingFilterWords(kind: SellingRegisterKind, f: SellingFilter, names: { customer?: string; branch?: string }): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  if (f.status !== '') parts.push(`status ${words(f.status)}`);
  if (f.kind !== '') parts.push(INVOICE_KIND_WORDS[f.kind] ?? f.kind);
  if (f.payment !== '') parts.push(`payment ${words(f.payment)}`);
  if (f.signing !== '') parts.push(`signing ${words(f.signing)}`);
  if (f.approval === 'pending') parts.push('waiting for approval');
  if (f.approval === 'none') parts.push('not waiting for approval');
  if (f.invoiced === 'with') parts.push('invoiced');
  if (f.invoiced === 'without') parts.push('not invoiced yet');
  if (names.customer !== undefined) parts.push(`customer ${names.customer}`);
  if (names.branch !== undefined) parts.push(`branch ${names.branch}`);
  if (f.currency !== '') parts.push(`in ${f.currency}`);
  if (f.from !== '' || f.to !== '') parts.push(`made ${dayRange(f.from, f.to)}`);
  if (f.minTotal !== '') parts.push(`at least ${f.minTotal}`);
  if (f.maxTotal !== '') parts.push(`at most ${f.maxTotal}`);
  const title = REGISTER_WORDS[kind].title;
  return parts.length === 0 ? `All ${title.toLowerCase()}` : `${title} ${parts.join(', ')}`;
}

async function fileOf(format: SellingFormat, table: ExportTable, facts: ExportFacts): Promise<Buffer> {
  if (format === 'csv') return Buffer.from(buildCsv(table, facts), 'utf8');
  if (format === 'xlsx') return buildXlsx(table, facts);
  return await buildPdf(table, facts);
}

export async function buildSellingFile(
  kind: SellingRegisterKind,
  data: { orders: readonly OrderRegisterRow[] } | { invoices: readonly SalesInvoiceRow[] },
  format: SellingFormat,
  input: { company: string; filter: SellingFilter; names: { customer?: string; branch?: string }; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const title = REGISTER_WORDS[kind].title;
  const table = 'orders' in data ? orderTable(data.orders, title) : invoiceTable(data.invoices, title);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: title,
    question: `${sellingFilterWords(kind, input.filter, input.names)}, ${SELLING_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: `${title} register 1`,
    printedAt: input.printedAt,
  };
  const content = await fileOf(format, table, facts);
  return {
    content,
    mime: MIME[format],
    fileName: exportFileName({ business: input.company, report: title.toLowerCase().replaceAll(' ', '-'), now: input.now, timeZone: input.timeZone, extension: format }),
  };
}
