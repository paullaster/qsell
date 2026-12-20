import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { PETTY_STATUS } from '@/lib/petty-cash';
import { VOUCHER_KINDS, VOUCHER_SORTS, type VoucherFilter } from '@/lib/petty-voucher-register';
import type { VoucherRow } from './voucher-register';

export const VOUCHER_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type VoucherFormat = (typeof VOUCHER_FORMATS)[number];
export const isVoucherFormat = (v: unknown): v is VoucherFormat => typeof v === 'string' && (VOUCHER_FORMATS as readonly string[]).includes(v);

const MIME: Record<VoucherFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The register as one table: a row for each cash-out, money as numbers so a spreadsheet adds them. A total is drawn only when every cash-out is in one currency. */
export function voucherTable(rows: readonly VoucherRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.number ?? 'Draft',
    PETTY_STATUS[r.status].label,
    r.floatName,
    VOUCHER_KINDS[r.kind],
    r.payeeName,
    r.description,
    r.receiptRef,
    r.createdAt.slice(0, 10),
    r.paidOn ?? '',
    r.currency,
    r.amount,
  ]);
  const total = body.reduce((n, row) => n + Number(row[10] ?? 0), 0);
  return {
    title: 'Petty cash cash-outs',
    columns: [
      { label: 'Voucher no.', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Float', kind: 'text' },
      { label: 'Kind', kind: 'text' },
      { label: 'Paid to', kind: 'text' },
      { label: 'For', kind: 'text' },
      { label: 'Receipt no.', kind: 'text' },
      { label: 'Written', kind: 'date' },
      { label: 'Paid on', kind: 'date' },
      { label: 'Currency', kind: 'text' },
      { label: 'Amount', kind: 'money' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', '', '', total] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function voucherFilterWords(f: VoucherFilter, names: { float?: string }): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  if (f.status !== '') parts.push(`status ${PETTY_STATUS[f.status].label}`);
  if (f.kind !== '') parts.push(VOUCHER_KINDS[f.kind].toLowerCase());
  if (names.float !== undefined) parts.push(`from ${names.float}`);
  if (f.writtenFrom !== '' || f.writtenTo !== '') {
    let range = `from ${f.writtenFrom} to ${f.writtenTo}`;
    if (f.writtenTo === '') range = `from ${f.writtenFrom}`;
    else if (f.writtenFrom === '') range = `up to ${f.writtenTo}`;
    parts.push(`written ${range}`);
  }
  if (f.minAmount !== '') parts.push(`at least ${f.minAmount}`);
  if (f.maxAmount !== '') parts.push(`at most ${f.maxAmount}`);
  if (f.mine) parts.push('written by the person downloading');
  return parts.length === 0 ? 'All petty cash cash-outs' : `Petty cash cash-outs ${parts.join(', ')}`;
}

export async function buildVoucherFile(
  rows: readonly VoucherRow[],
  format: VoucherFormat,
  input: { company: string; filter: VoucherFilter; names: { float?: string }; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = voucherTable(rows);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Petty cash cash-outs',
    question: `${voucherFilterWords(input.filter, input.names)}, ${VOUCHER_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Petty cash cash-out register 1',
    printedAt: input.printedAt,
  };
  let content: Buffer;
  if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
  else if (format === 'xlsx') content = buildXlsx(table, facts);
  else content = await buildPdf(table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'petty-cash-cash-outs', now: input.now, timeZone: input.timeZone, extension: format }) };
}
