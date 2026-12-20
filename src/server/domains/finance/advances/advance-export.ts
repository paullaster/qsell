import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { ADVANCE_KIND, ADVANCE_VIEWS, AGE_BANDS, statusWords, type AdvanceFilter, type AgeingFilter } from '@/lib/advance-payment';
import type { AdvanceExportRow, AgeingLine } from './advance-service';

export const ADVANCE_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type AdvanceFormat = (typeof ADVANCE_FORMATS)[number];
export const isAdvanceFormat = (v: unknown): v is AdvanceFormat => typeof v === 'string' && (ADVANCE_FORMATS as readonly string[]).includes(v);

const MIME: Record<AdvanceFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The advances as one table, newest first. Money is numbers so a spreadsheet adds them; a total is drawn only when every row is in one currency. */
export function advanceTable(rows: readonly AdvanceExportRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.number ?? r.order ?? '',
    ADVANCE_KIND[r.kind],
    statusWords({ status: r.status, kind: r.kind, amount: r.amount, recovered: r.recovered }).label,
    r.payee,
    r.writtenOn,
    r.paidOn ?? '',
    r.deadline ?? '',
    r.currency,
    Number(r.amount),
    Number(r.recovered),
    Number(r.amount) - Number(r.recovered),
    r.reason,
  ]);
  const sum = (i: 8 | 9 | 10) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Advance payments',
    columns: [
      { label: 'Advance no.', kind: 'text' },
      { label: 'Kind', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Paid to', kind: 'text' },
      { label: 'Written on', kind: 'date' },
      { label: 'Paid on', kind: 'date' },
      { label: 'Account for by', kind: 'date' },
      { label: 'Currency', kind: 'text' },
      { label: 'Amount', kind: 'money' },
      { label: 'Cleared', kind: 'money' },
      { label: 'Left', kind: 'money' },
      { label: 'For', kind: 'text' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', sum(8), sum(9), sum(10), ''] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function advanceFilterWords(f: AdvanceFilter): string {
  const parts: string[] = [];
  if (f.view !== 'all') parts.push(ADVANCE_VIEWS.find((v) => v.id === f.view)?.label.toLowerCase() ?? '');
  if (f.search !== '') parts.push(`matching “${f.search}”`);
  if (f.kind !== '') parts.push(`of kind ${ADVANCE_KIND[f.kind].toLowerCase()}`);
  if (f.from !== '' && f.to !== '') parts.push(`written from ${f.from} to ${f.to}`);
  else if (f.from !== '') parts.push(`written from ${f.from}`);
  else if (f.to !== '') parts.push(`written up to ${f.to}`);
  const named = parts.filter((p) => p !== '');
  return named.length === 0 ? 'All advance payments' : `Advance payments ${named.join(', ')}`;
}

async function render(format: AdvanceFormat, table: ExportTable, facts: ExportFacts): Promise<Buffer> {
  if (format === 'csv') return Buffer.from(buildCsv(table, facts), 'utf8');
  if (format === 'xlsx') return buildXlsx(table, facts);
  return await buildPdf(table, facts);
}

export async function buildAdvanceFile(
  rows: readonly AdvanceExportRow[],
  format: AdvanceFormat,
  input: { company: string; filter: AdvanceFilter; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = advanceTable(rows);
  const facts: ExportFacts = { companyName: input.company, reportTitle: 'Advance payments', question: `${advanceFilterWords(input.filter)}, newest first`, asOf: input.now.toISOString(), scope: '', definitionsVersion: 'Advance payment register 1', printedAt: input.printedAt };
  const content = await render(format, table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'advance-payments', now: input.now, timeZone: input.timeZone, extension: format }) };
}

/** What is still out, by holder and age, as one table: the oldest first, money as numbers so a spreadsheet adds them. */
export function ageingTable(lines: readonly AgeingLine[]): ExportTable {
  const one = new Set(lines.map((l) => l.currency)).size === 1;
  const body: ExportCell[][] = lines.map((l) => [l.name, ADVANCE_KIND[l.kind], l.advances, l.oldest, l.currency, Number(l.d0_30), Number(l.d31_60), Number(l.d61_90), Number(l.d91_plus), Number(l.total)]);
  const sum = (i: 5 | 6 | 7 | 8 | 9) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Advances still out',
    columns: [
      { label: 'Held by', kind: 'text' },
      { label: 'Kind', kind: 'text' },
      { label: 'Advances', kind: 'count' },
      { label: 'Oldest, days', kind: 'count' },
      { label: 'Currency', kind: 'text' },
      ...AGE_BANDS.map((b) => ({ label: b.label, kind: 'money' as const })),
      { label: 'Total left', kind: 'money' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', sum(5), sum(6), sum(7), sum(8), sum(9)] as ExportCell[] } : {}),
  };
}

export async function buildAgeingFile(
  lines: readonly AgeingLine[],
  format: AdvanceFormat,
  input: { company: string; filter: AgeingFilter; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = ageingTable(lines);
  const kind = input.filter.kind === '' ? 'all kinds' : ADVANCE_KIND[input.filter.kind].toLowerCase();
  const facts: ExportFacts = { companyName: input.company, reportTitle: 'Advances still out', question: `Advances paid and not yet cleared, ${kind}, aged at ${input.filter.asOf}, oldest first`, asOf: input.now.toISOString(), scope: '', definitionsVersion: 'Advance ageing 1', printedAt: input.printedAt };
  const content = await render(format, table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'advances-still-out', now: input.now, timeZone: input.timeZone, extension: format }) };
}
