import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { VOUCHER_KIND, VOUCHER_STATUS, VOUCHER_VIEWS, type VoucherFilter, type VoucherKind, type VoucherStatus } from '@/lib/vendor-payment';
import type { VoucherExportRow } from './payment-register';

export const VOUCHER_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type VoucherFormat = (typeof VOUCHER_FORMATS)[number];
export const isVoucherFormat = (v: unknown): v is VoucherFormat => typeof v === 'string' && (VOUCHER_FORMATS as readonly string[]).includes(v);

const MIME: Record<VoucherFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The vouchers as one table, newest first. Money is numbers so a spreadsheet adds them; a total is drawn only when every voucher is in one currency. */
export function voucherTable(rows: readonly VoucherExportRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.number ?? 'Draft',
    VOUCHER_STATUS[r.status as VoucherStatus].label,
    VOUCHER_KIND[r.kind as VoucherKind],
    r.vendorName,
    r.methodName,
    r.createdOn,
    r.paidOn ?? '',
    r.reference ?? '',
    r.currency,
    Number(r.amount),
    Number(r.withholding),
    Number(r.discount),
    Number(r.cash),
  ]);
  const sum = (i: 9 | 10 | 11 | 12) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Payment vouchers',
    columns: [
      { label: 'Voucher no.', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'For', kind: 'text' },
      { label: 'Vendor', kind: 'text' },
      { label: 'Paid by', kind: 'text' },
      { label: 'Written on', kind: 'date' },
      { label: 'Paid on', kind: 'date' },
      { label: 'Payment reference', kind: 'text' },
      { label: 'Currency', kind: 'text' },
      { label: 'Amount', kind: 'money' },
      { label: 'Tax withheld', kind: 'money' },
      { label: 'Discount taken', kind: 'money' },
      { label: 'Cash out', kind: 'money' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', '', sum(9), sum(10), sum(11), sum(12)] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function voucherFilterWords(f: VoucherFilter): string {
  const parts: string[] = [];
  if (f.view !== 'all') parts.push(VOUCHER_VIEWS.find((v) => v.id === f.view)?.label.toLowerCase() ?? '');
  if (f.search !== '') parts.push(`matching “${f.search}”`);
  if (f.kind !== '') parts.push(`for ${VOUCHER_KIND[f.kind].toLowerCase()}`);
  if (f.from !== '' && f.to !== '') parts.push(`written from ${f.from} to ${f.to}`);
  else if (f.from !== '') parts.push(`written from ${f.from}`);
  else if (f.to !== '') parts.push(`written up to ${f.to}`);
  const named = parts.filter((p) => p !== '');
  return named.length === 0 ? 'All payment vouchers' : `Payment vouchers ${named.join(', ')}`;
}

async function render(format: VoucherFormat, table: ExportTable, facts: ExportFacts): Promise<Buffer> {
  if (format === 'csv') return Buffer.from(buildCsv(table, facts), 'utf8');
  if (format === 'xlsx') return buildXlsx(table, facts);
  return await buildPdf(table, facts);
}

export async function buildVoucherFile(
  rows: readonly VoucherExportRow[],
  format: VoucherFormat,
  input: { company: string; filter: VoucherFilter; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = voucherTable(rows);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Payment vouchers',
    question: `${voucherFilterWords(input.filter)}, newest first`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Payment voucher register 1',
    printedAt: input.printedAt,
  };
  const content = await render(format, table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'payment-vouchers', now: input.now, timeZone: input.timeZone, extension: format }) };
}
