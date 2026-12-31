import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { isPoFormat, type PoFormat } from '@/server/domains/vendors/po-export';
import { MY_SORTS, type MyFilter, type MySort } from '@/lib/my-requests';
import { triggerByCode } from './domain/triggers';

export const isMyRequestsFormat = isPoFormat;
/** Every document needs its description read from its own module, so a download is bounded well below a list's reach. */
export const MY_EXPORT_MAX = 5_000;

const MIME: Record<PoFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};
const STATUS = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected' } as const;

const statusWords = (status: string): string => (status === 'pending' || status === 'approved' || status === 'rejected' ? STATUS[status] : status);

export interface MyRequestExportRow {
  title: string;
  kind: string;
  status: string;
  amount: number;
  sentOn: string;
}

export function myRequestsTable(rows: readonly MyRequestExportRow[]): ExportTable {
  const body: ExportCell[][] = rows.map((r) => [r.title, r.kind, statusWords(r.status), r.sentOn, r.amount]);
  return {
    title: 'My requests',
    columns: [
      { label: 'Document', kind: 'text' },
      { label: 'Kind', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Sent on', kind: 'date' },
      { label: 'Amount', kind: 'money' },
    ],
    rows: body,
  };
}

export const kindOf = (trigger: string): string => triggerByCode(trigger)?.label ?? trigger;

async function bytesOf(table: ExportTable, facts: ExportFacts, format: PoFormat): Promise<Buffer> {
  if (format === 'csv') return Buffer.from(buildCsv(table, facts), 'utf8');
  if (format === 'xlsx') return buildXlsx(table, facts);
  return await buildPdf(table, facts);
}

async function fileOf(table: ExportTable, question: string, report: string, format: PoFormat, input: { company: string; now: Date; timeZone: string; printedAt: string }) {
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: table.title,
    question,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: `${table.title} 1`,
    printedAt: input.printedAt,
  };
  const content = await bytesOf(table, facts, format);
  return {
    content,
    mime: MIME[format],
    fileName: exportFileName({ business: input.company, report, now: input.now, timeZone: input.timeZone, extension: format }),
  };
}

interface Setting {
  company: string;
  now: Date;
  timeZone: string;
  printedAt: string;
}

export function buildMyRequestsFile(rows: readonly MyRequestExportRow[], format: PoFormat, input: Setting & { filter: MyFilter }) {
  const f = input.filter;
  const which = f.status === '' ? 'All my documents sent for approval' : `My documents that are ${STATUS[f.status].toLowerCase()}`;
  const question = `${which}${f.query === '' ? '' : `, matching “${f.query}”`}, ${MY_SORTS[f.sort].toLowerCase()}`;
  return fileOf(myRequestsTable(rows), question, 'my-requests', format, input);
}

export interface InboxExportRow {
  title: string;
  kind: string;
  askedBy: string;
  amount: number;
  waitingSince: string;
  overdue: boolean;
}

export function buildInboxFile(rows: readonly InboxExportRow[], format: PoFormat, input: Setting & { query: string; overdueOnly: boolean; sort: MySort }) {
  const table: ExportTable = {
    title: 'Waiting on me',
    columns: [
      { label: 'Document', kind: 'text' },
      { label: 'Kind', kind: 'text' },
      { label: 'Asked by', kind: 'text' },
      { label: 'Waiting since', kind: 'date' },
      { label: 'Amount', kind: 'money' },
      { label: 'Timing', kind: 'text' },
    ],
    rows: rows.map((r): ExportCell[] => [r.title, r.kind, r.askedBy, r.waitingSince, r.amount, r.overdue ? 'Overdue' : '']),
  };
  const question = `${input.overdueOnly ? 'Documents overdue for my decision' : 'All documents waiting for my decision'}${input.query === '' ? '' : `, matching “${input.query}”`}, ${MY_SORTS[input.sort].toLowerCase()}`;
  return fileOf(table, question, 'waiting-on-me', format, input);
}
