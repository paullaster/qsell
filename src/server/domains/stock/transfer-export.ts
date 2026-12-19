import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { TRANSFER_STATE_WORDS, isTransferState } from '@/lib/stock-documents';
import { TRANSFER_SORTS, type TransferFilter } from '@/lib/transfer-register';
import { isPoFormat, type PoFormat } from '@/server/domains/vendors/po-export';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { TransferRow } from './transfer-register';

export const isTransferFormat = isPoFormat;
const MIME: Record<PoFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const stateWords = (state: string): string => (isTransferState(state) ? TRANSFER_STATE_WORDS[state].label : state);

/** The register as one table, days as the business saw them. A date that was never reached is left empty, not written as a stand-in. */
export function transferTable(rows: readonly TransferRow[], timeZone: string): ExportTable {
  const day = (iso: string | null): string => (iso === null ? '' : businessDate(new Date(iso), timeZone));
  const body: ExportCell[][] = rows.map((r) => [
    r.number,
    stateWords(r.state),
    r.fromCode,
    r.fromName,
    r.toCode,
    r.toName,
    r.lines,
    day(r.createdAt),
    r.createdByName,
    day(r.shippedAt),
    day(r.lastReceivedAt),
    r.daysOnItsWay ?? '',
    r.late ? 'Late' : '',
  ]);
  return {
    title: 'Stock transfers',
    columns: [
      { label: 'Transfer no.', kind: 'text' },
      { label: 'Status', kind: 'text' },
      { label: 'From', kind: 'text' },
      { label: 'From place', kind: 'text' },
      { label: 'To', kind: 'text' },
      { label: 'To place', kind: 'text' },
      { label: 'Products', kind: 'count' },
      { label: 'Raised on', kind: 'date' },
      { label: 'Raised by', kind: 'text' },
      { label: 'Sent on', kind: 'date' },
      { label: 'Last received on', kind: 'date' },
      { label: 'Days on its way', kind: 'count' },
      { label: 'Timing', kind: 'text' },
    ],
    rows: body,
  };
}

export async function buildTransferFile(rows: readonly TransferRow[], format: PoFormat, input: { company: string; filter: TransferFilter; now: Date; timeZone: string; printedAt: string }) {
  const table = transferTable(rows, input.timeZone);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: 'Stock transfers',
    question: `${input.filter.state === '' ? 'All stock transfers' : `Stock transfers that are ${stateWords(input.filter.state).toLowerCase()}`}${input.filter.query === '' ? '' : `, matching “${input.filter.query}”`}, ${TRANSFER_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Transfer register 1',
    printedAt: input.printedAt,
  };
  let content: Buffer;
  if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
  else if (format === 'xlsx') content = buildXlsx(table, facts);
  else content = await buildPdf(table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: 'stock-transfers', now: input.now, timeZone: input.timeZone, extension: format }) };
}
