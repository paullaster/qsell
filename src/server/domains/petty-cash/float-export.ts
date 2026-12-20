import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { FLOAT_SORTS, FLOAT_STATES, type FloatFilter } from '@/lib/petty-float-register';
import type { FloatRow } from './float-register';

export const FLOAT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type FloatFormat = (typeof FLOAT_FORMATS)[number];
export const isFloatFormat = (v: unknown): v is FloatFormat => typeof v === 'string' && (FLOAT_FORMATS as readonly string[]).includes(v);

const MIME: Record<FloatFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The register as one table: a row for each float, money as numbers so a spreadsheet adds them. A total is drawn only when every float is in one currency. */
export function floatTable(rows: readonly FloatRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.code,
    r.name,
    r.active ? FLOAT_STATES.on : FLOAT_STATES.off,
    r.custodianName ?? '',
    r.currency,
    r.balance,
    r.minimumBalance,
    r.floatAmount,
    r.perVoucherLimit,
    r.dailyLimit,
    r.spentToday,
    r.waitingForTopUp,
    r.low && r.active ? 'Below its minimum' : '',
  ]);
  const sum = (i: 5 | 7 | 10) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Petty cash floats',
    columns: [
      { label: 'Code', kind: 'text' },
      { label: 'Float', kind: 'text' },
      { label: 'State', kind: 'text' },
      { label: 'Looked after by', kind: 'text' },
      { label: 'Currency', kind: 'text' },
      { label: 'Cash in the float', kind: 'money' },
      { label: 'Minimum balance', kind: 'money' },
      { label: 'Topped up to', kind: 'money' },
      { label: 'Most one voucher', kind: 'money' },
      { label: 'Most in a day', kind: 'money' },
      { label: 'Paid out today', kind: 'money' },
      { label: 'Cash-outs not yet topped up', kind: 'count' },
      { label: 'Level', kind: 'text' },
    ],
    rows: body,
    ...(one && body.length > 0 ? { totals: ['Total', '', '', '', '', sum(5), '', sum(7), '', '', sum(10), null, ''] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function floatFilterWords(f: FloatFilter, names: { custodian?: string }): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  if (f.state !== '') parts.push(FLOAT_STATES[f.state].toLowerCase());
  if (names.custodian !== undefined) parts.push(`looked after by ${names.custodian}`);
  if (f.currency !== '') parts.push(`in ${f.currency}`);
  if (f.minCash !== '') parts.push(`holding at least ${f.minCash}`);
  if (f.maxCash !== '') parts.push(`holding at most ${f.maxCash}`);
  if (f.lowOnly) parts.push('below their minimum');
  if (f.needsTopUp) parts.push('with cash-outs not yet topped up');
  if (f.mine) parts.push('looked after by the person downloading');
  return parts.length === 0 ? 'All petty cash floats' : `Petty cash floats ${parts.join(', ')}`;
}

export async function buildFloatFile(
  rows: readonly FloatRow[],
  format: FloatFormat,
  input: { company: string; filter: FloatFilter; names: { custodian?: string }; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = floatTable(rows);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Petty cash floats',
    question: `${floatFilterWords(input.filter, input.names)}, ${FLOAT_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Petty cash float register 1',
    printedAt: input.printedAt,
  };
  let content: Buffer;
  if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
  else if (format === 'xlsx') content = buildXlsx(table, facts);
  else content = await buildPdf(table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'petty-cash-floats', now: input.now, timeZone: input.timeZone, extension: format }) };
}
