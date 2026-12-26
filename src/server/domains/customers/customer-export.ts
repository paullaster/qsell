import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { ACCOUNT_WORDS, BLOCK_WORDS, CUSTOMER_SORTS, blockedWords, type CustomerFilter } from '@/lib/customer-register';
import type { CustomerListRow } from './customer-register';

export const CUSTOMER_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type CustomerFormat = (typeof CUSTOMER_FORMATS)[number];
export const isCustomerFormat = (v: unknown): v is CustomerFormat => typeof v === 'string' && (CUSTOMER_FORMATS as readonly string[]).includes(v);

const MIME: Record<CustomerFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The list as one table, a row for each customer. A value a customer does not have is left empty, and money is a number so a spreadsheet adds it. */
export function customerTable(rows: readonly CustomerListRow[], zone: string): ExportTable {
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: zone });
  const body: ExportCell[][] = rows.map((r) => [
    r.number,
    r.name,
    ACCOUNT_WORDS[r.accountType] ?? r.accountType,
    r.phone ?? '',
    r.email ?? '',
    r.buyerKraPin ?? '',
    r.city ?? '',
    r.profile ?? '',
    r.isActive ? 'Active' : 'Inactive',
    blockedWords(r.blocked),
    r.accountType === 'credit' ? r.creditLimit : null,
    r.accountType === 'credit' ? r.paymentTermDays : null,
    r.balance,
    day(r.createdAt),
  ]);
  const sum = (i: 10 | 12) => body.reduce((n, row) => n + Number(row[i] ?? 0), 0);
  return {
    title: 'Customers',
    columns: [
      { label: 'Customer no.', kind: 'text' },
      { label: 'Name', kind: 'text' },
      { label: 'Account', kind: 'text' },
      { label: 'Phone', kind: 'text' },
      { label: 'Email', kind: 'text' },
      { label: 'Tax PIN', kind: 'text' },
      { label: 'City', kind: 'text' },
      { label: 'Profile', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Blocked', kind: 'text' },
      { label: 'Credit limit', kind: 'money' },
      { label: 'Payment terms (days)', kind: 'count' },
      { label: 'Balance', kind: 'money' },
      { label: 'Opened', kind: 'date' },
    ],
    rows: body,
    ...(body.length > 0 ? { totals: ['Total', '', '', '', '', '', '', '', '', '', sum(10), null, sum(12), ''] as ExportCell[] } : {}),
  };
}

/** In words, what the list was narrowed by, so the file says what it holds. */
export function customerFilterWords(f: CustomerFilter, names: { profile?: string; group?: string }): string {
  const parts: string[] = [];
  if (f.query !== '') parts.push(`matching “${f.query}”`);
  if (f.accountType !== '') parts.push(`${(ACCOUNT_WORDS[f.accountType] ?? f.accountType).toLowerCase()} accounts`);
  if (f.blocked !== '') parts.push((BLOCK_WORDS[f.blocked] ?? f.blocked).toLowerCase());
  if (f.status !== '') parts.push(f.status);
  if (names.profile !== undefined) parts.push(`profile ${names.profile}`);
  if (names.group !== undefined) parts.push(`in group ${names.group}`);
  if (f.createdFrom !== '' && f.createdTo !== '') parts.push(`opened from ${f.createdFrom} to ${f.createdTo}`);
  else if (f.createdFrom !== '') parts.push(`opened from ${f.createdFrom}`);
  else if (f.createdTo !== '') parts.push(`opened up to ${f.createdTo}`);
  if (f.owing) parts.push('owing money');
  if (f.overLimit) parts.push('over their credit limit');
  return parts.length === 0 ? 'All customers' : `Customers ${parts.join(', ')}`;
}

export async function buildCustomerFile(
  rows: readonly CustomerListRow[],
  format: CustomerFormat,
  input: { company: string; filter: CustomerFilter; names: { profile?: string; group?: string }; now: Date; timeZone: string; printedAt: string },
): Promise<{ content: Buffer; mime: string; fileName: string }> {
  const table = customerTable(rows, input.timeZone);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Customers',
    question: `${customerFilterWords(input.filter, input.names)}, ${CUSTOMER_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Customer list 1',
    printedAt: input.printedAt,
  };
  let content: Buffer;
  if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
  else if (format === 'xlsx') content = buildXlsx(table, facts);
  else content = await buildPdf(table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'customers', now: input.now, timeZone: input.timeZone, extension: format }) };
}
