import { sql } from 'drizzle-orm';
import type { drizzleDb } from '@/server/db/drizzle/client';
import { escapeLike } from '@/server/domains/lookups/request';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { isPrintDocument } from '@/lib/print-profiles';

type Db = typeof drizzleDb;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const PRINT_HISTORY_PAGE = 30;

export interface PrintHistoryFilter {
  kind?: string;
  /** First and last day in the business's own time zone, YYYY-MM-DD. Open ended when left out. */
  from?: string;
  to?: string;
  /** Part of a document number or of the name of the person who printed. */
  query?: string;
  cursor?: string | null;
}

export interface PrintHistoryRow {
  id: string;
  kind: string;
  documentId: string;
  documentNumber: string;
  copyNo: number;
  channel: string;
  printerType: string;
  printerName: string;
  paper: string;
  printedBy: string;
  printedAt: string;
}

export interface PrintHistoryTotals {
  printouts: number;
  originals: number;
  copies: number;
  /** Documents printed more than once. */
  reprinted: number;
}

interface Raw extends Record<string, unknown> {
  id: string;
  kind: string;
  document_id: string;
  document_number: string;
  copy_no: number;
  channel: string;
  printer_type: string;
  printer_name: string;
  paper: string;
  who: string;
  at: string;
}

/**
 * The printouts a company has made, newest first, for the person who checks that documents are not being printed over and over.
 * Always company-wide; the caller's permission decides who may read it.
 */
export class PrintHistory {
  constructor(private readonly db: Db) {}

  private where(companyId: string, f: PrintHistoryFilter) {
    const zone = businessTimeZone();
    const query = (f.query ?? '').trim().slice(0, 100);
    const pattern = `%${escapeLike(query)}%`;
    return sql`
      e.company_id = ${companyId}::uuid
      ${f.kind !== undefined && isPrintDocument(f.kind) ? sql`AND e.document_kind = ${f.kind}` : sql``}
      ${f.from !== undefined && DAY.test(f.from) ? sql`AND (e.printed_at AT TIME ZONE ${zone})::date >= ${f.from}::date` : sql``}
      ${f.to !== undefined && DAY.test(f.to) ? sql`AND (e.printed_at AT TIME ZONE ${zone})::date <= ${f.to}::date` : sql``}
      ${query === '' ? sql`` : sql`AND (e.document_number ILIKE ${pattern} OR coalesce(u.name, e.printed_by) ILIKE ${pattern})`}`;
  }

  private static readonly FROM = sql`FROM document_print_events e LEFT JOIN users u ON u.id::text = e.printed_by`;

  async page(companyId: string, f: PrintHistoryFilter): Promise<{ rows: PrintHistoryRow[]; nextCursor: string | null }> {
    // The id grows with every printout, so it orders them exactly and needs no timestamp in the cursor.
    const after = typeof f.cursor === 'string' && /^\d{1,18}$/.test(f.cursor) ? f.cursor : null;
    const found = await this.db.execute<Raw>(sql`
      SELECT e.id::text AS id, e.document_kind AS kind, e.document_id, e.document_number, e.copy_no, e.channel, e.printer_type, e.printer_name,
             e.paper_label AS paper, coalesce(u.name, CASE WHEN e.printed_by = 'customer' THEN 'The customer' ELSE e.printed_by END) AS who, e.printed_at::text AS at
      ${PrintHistory.FROM}
      WHERE ${this.where(companyId, f)}
        ${after === null ? sql`` : sql`AND e.id < ${after}::bigint`}
      ORDER BY e.id DESC
      LIMIT ${PRINT_HISTORY_PAGE + 1}`);
    const rows = [...found];
    const shown = rows.slice(0, PRINT_HISTORY_PAGE);
    const last = shown.at(-1);
    return {
      rows: shown.map((r) => ({ id: r.id, kind: r.kind, documentId: r.document_id, documentNumber: r.document_number, copyNo: r.copy_no, channel: r.channel, printerType: r.printer_type, printerName: r.printer_name, paper: r.paper, printedBy: r.who, printedAt: r.at })),
      nextCursor: rows.length > PRINT_HISTORY_PAGE && last !== undefined ? last.id : null,
    };
  }

  async totals(companyId: string, f: PrintHistoryFilter): Promise<PrintHistoryTotals> {
    const [row] = await this.db.execute<{ printouts: string; originals: string; copies: string; reprinted: string }>(sql`
      SELECT count(*)::text AS printouts,
             count(*) FILTER (WHERE e.copy_no = 1)::text AS originals,
             count(*) FILTER (WHERE e.copy_no > 1)::text AS copies,
             (SELECT count(*) FROM (SELECT 1 ${PrintHistory.FROM} WHERE ${this.where(companyId, f)} GROUP BY e.document_kind, e.document_id HAVING count(*) > 1) d)::text AS reprinted
      ${PrintHistory.FROM}
      WHERE ${this.where(companyId, f)}`);
    return { printouts: Number(row?.printouts ?? 0), originals: Number(row?.originals ?? 0), copies: Number(row?.copies ?? 0), reprinted: Number(row?.reprinted ?? 0) };
  }
}
