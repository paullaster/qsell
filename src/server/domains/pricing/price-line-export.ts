import { buildCsv } from '@/server/domains/reports/export/csv';
import { exportFileName } from '@/server/domains/reports/export/file-name';
import { buildPdf } from '@/server/domains/reports/export/pdf';
import { buildXlsx } from '@/server/domains/reports/export/xlsx';
import type { ExportCell, ExportFacts, ExportTable } from '@/server/domains/reports/export/table';
import { PRICE_LINE_SORTS, type PriceLineFilter } from '@/lib/price-line-register';
import { isPoFormat, type PoFormat } from '@/server/domains/vendors/po-export';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { PriceLineRow } from './price-line-register';

export const isPriceLineFormat = isPoFormat;
const MIME: Record<PoFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The prices of a list as one table: money stays a number so a spreadsheet adds it, and what a line has not is left empty. */
export function priceLineTable(rows: readonly PriceLineRow[], list: { name: string; currency: string; taxInclusive: boolean }, timeZone: string): ExportTable {
  const day = (iso: string | null): string => (iso === null ? '' : businessDate(new Date(iso), timeZone));
  const body: ExportCell[][] = rows.map((r) => [
    r.name,
    r.sku,
    r.unitCode,
    r.perBase ?? '',
    r.price,
    r.standard ?? '',
    r.standard !== null && r.standard > 0 ? Math.round(((r.price - r.standard) / r.standard) * 1000) / 10 : '',
    r.tiers.map((t) => `${String(t.fromQty)}+: ${String(t.price)}`).join('; '),
    r.floorPrice ?? '',
    day(r.lockedUntil),
    day(r.validFrom),
  ]);
  return {
    title: `Prices in ${list.name}`,
    columns: [
      { label: 'Item', kind: 'text' },
      { label: 'SKU', kind: 'text' },
      { label: 'Unit', kind: 'text' },
      { label: 'Holds', kind: 'count' },
      { label: `Price (${list.currency}, ${list.taxInclusive ? 'with tax' : 'before tax'})`, kind: 'money' },
      { label: `Standard (${list.currency})`, kind: 'money' },
      { label: '% against standard', kind: 'text' },
      { label: 'Breaks', kind: 'text' },
      { label: 'Floor price', kind: 'money' },
      { label: 'Fixed until', kind: 'date' },
      { label: 'Since', kind: 'date' },
    ],
    rows: body,
  };
}

export async function buildPriceLineFile(rows: readonly PriceLineRow[], format: PoFormat, input: { company: string; list: { name: string; currency: string; taxInclusive: boolean }; filter: PriceLineFilter; now: Date; timeZone: string; printedAt: string }) {
  const table = priceLineTable(rows, input.list, input.timeZone);
  const facts: ExportFacts = {
    companyName: input.company,
    reportTitle: `Prices in ${input.list.name}`,
    question: `Prices in the price list ${input.list.name}${input.filter.query === '' ? '' : `, matching “${input.filter.query}”`}, ${PRICE_LINE_SORTS[input.filter.sort].toLowerCase()}`,
    asOf: input.now.toISOString(),
    scope: '',
    definitionsVersion: 'Price list prices 1',
    printedAt: input.printedAt,
  };
  let content: Buffer;
  if (format === 'csv') content = Buffer.from(buildCsv(table, facts), 'utf8');
  else if (format === 'xlsx') content = buildXlsx(table, facts);
  else content = await buildPdf(table, facts);
  return { content, mime: MIME[format], fileName: exportFileName({ business: input.company, report: `prices-${input.list.name}`, now: input.now, timeZone: input.timeZone, extension: format }) };
}
