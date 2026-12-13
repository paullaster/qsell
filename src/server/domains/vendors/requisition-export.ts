import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { REQUISITION_STATUS } from '@/lib/purchase-requisition';
import { REQ_SORTS, type ReqFilter } from '@/lib/requisition-register';
import { isPoFormat, type PoFormat } from './po-export';
import type { ReqRow } from './requisition-register';

export const isReqFormat = isPoFormat;
const MIME: Record<PoFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The register as one table; money stays a number so a spreadsheet adds it. A total row only when every requisition is in one currency. */
export function requisitionTable(rows: readonly ReqRow[]): ExportTable {
  const one = new Set(rows.map((r) => r.currency)).size === 1;
  const body: ExportCell[][] = rows.map((r) => [
    r.number ?? 'Draft',
    REQUISITION_STATUS[r.status as keyof typeof REQUISITION_STATUS]?.label ?? r.status,
    r.title,
    r.category,
    r.branch ?? '',
    r.requester ?? '',
    r.createdAt.slice(0, 10),
    r.neededBy ?? '',
    r.items,
    r.currency,
    r.estimatedTotal,
    r.overdue ? 'Overdue' : '',
  ]);
  return {
    title: 'Purchase requisitions',
    columns: [
      { label: 'Requisition no.', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'Title', kind: 'text' },
      { label: 'Kind of purchase', kind: 'text' },
      { label: 'Branch', kind: 'text' },
      { label: 'Asked by', kind: 'text' },
      { label: 'Written on', kind: 'date' },
      { label: 'Needed by', kind: 'date' },
      { label: 'Items', kind: 'count' },
      { label: 'Currency', kind: 'text' },
      { label: 'Estimated total', kind: 'money' },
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
            body.reduce((n, r) => n + Number(r[10] ?? 0), 0),
            '',
          ] as ExportCell[],
        }
      : {}),
  };
}

export async function buildRequisitionFile(
  rows: readonly ReqRow[],
  format: PoFormat,
  input: { company: string; filter: ReqFilter; now: Date; timeZone: string; printedAt: string },
) {
  const table = requisitionTable(rows);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Purchase requisitions',
    question: `${input.filter.status === '' ? 'All purchase requisitions' : `Purchase requisitions that are ${REQUISITION_STATUS[input.filter.status as keyof typeof REQUISITION_STATUS]?.label.toLowerCase() ?? input.filter.status}`}${input.filter.query === '' ? '' : `, matching “${input.filter.query}”`}, ${REQ_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Requisition register 1',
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
      report: 'purchase-requisitions',
      now: input.now,
      timeZone: input.timeZone,
      extension: format,
    }),
  };
}
