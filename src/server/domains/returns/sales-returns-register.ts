import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { decodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { PAGE_SIZE, pageOf } from '@/server/domains/settings/paging';
import { SALES_RETURN_KINDS, type SalesReturnKind } from '@/lib/returns/sales-return-kinds';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';

export type ReturnStatusFilter = 'all' | 'open' | 'finished';

export interface SalesReturnRow {
  /** The credit note's id. */
  id: string;
  creditNoteNo: string;
  at: string;
  module: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  currency: string;
  amount: number;
  reasonCode: string;
  reasonNote: string | null;
  /** `none`, or the status of the return receipt (goods expected back). */
  goods: string;
  returnReceiptId: string | null;
  returnReceiptNumber: string | null;
  /** What was found when the goods were counted: conditions and what was done with them. Empty until counted. */
  conditions: string[];
  dispositions: string[];
  /** The counter's refund stage, when the return was taken at the till. */
  refund: string | null;
  finished: boolean;
}

export interface SalesReturnFilter {
  kind: SalesReturnKind;
  /** First and last day, as YYYY-MM-DD in the business's own time zone. Open ended when empty. */
  from?: string;
  to?: string;
  status?: ReturnStatusFilter;
  query?: string;
  cursor?: string | null;
}

export interface SalesReturnTotals {
  count: number;
  amount: number;
  damagedCount: number;
  open: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

interface Raw extends Record<string, unknown> {
  id: string;
  credit_note_no: string;
  key: string;
  at: string;
  module: string;
  order_id: string;
  order_number: string;
  customer_name: string | null;
  currency: string;
  amount: string;
  reason_code: string;
  reason_note: string | null;
  goods: string;
  receipt_id: string | null;
  receipt_number: string | null;
  conditions: string | null;
  dispositions: string | null;
  refund: string | null;
  finished: boolean;
}

/** A van's return is a counter return made on a van day: it has its own list, and is left out of the cash sale returns. */
function vanClause(kind: SalesReturnKind) {
  if (kind === 'van') return sql`AND EXISTS (SELECT 1 FROM van_day_returns vr WHERE vr.counter_return_id = cr.id)`;
  if (kind === 'cash') return sql`AND NOT EXISTS (SELECT 1 FROM van_day_returns vr WHERE vr.counter_return_id = cr.id)`;
  return sql``;
}

function statusClause(status: ReturnStatusFilter | undefined) {
  if (status === 'open') return sql`AND NOT done.finished`;
  if (status === 'finished') return sql`AND done.finished`;
  return sql``;
}

const words = (list: string | null): string[] => (list === null || list === '' ? [] : list.split(','));

/**
 * Every return of sales as one register, narrowed to one kind of sale. A return is a credit note; beside it sit the goods expected back
 * (the return receipt) and, for a counter sale, the refund. Always company-wide: the caller's permission decides who may read.
 */
export class SalesReturnsRegister {
  constructor(private readonly db: DrizzleDb) {}

  private where(companyId: string, f: SalesReturnFilter) {
    const modules = SALES_RETURN_KINDS[f.kind].modules;
    const zone = businessTimeZone();
    const query = (f.query ?? '').trim().slice(0, 100);
    const pattern = `%${escapeLike(query)}%`;
    return sql`
      cn.company_id = ${companyId}::uuid
      AND cn.module IN (${sql.join(modules.map((m) => sql`${m}`), sql`, `)})
      ${f.from !== undefined && DAY.test(f.from) ? sql`AND (cn.created_at AT TIME ZONE ${zone})::date >= ${f.from}::date` : sql``}
      ${f.to !== undefined && DAY.test(f.to) ? sql`AND (cn.created_at AT TIME ZONE ${zone})::date <= ${f.to}::date` : sql``}
      ${query === '' ? sql`` : sql`AND (cn.credit_note_no ILIKE ${pattern} OR cn.source_ref ILIKE ${pattern} OR coalesce(inv.customer_name, '') ILIKE ${pattern})`}
      ${vanClause(f.kind)}
      ${statusClause(f.status)}`;
  }

  private static readonly FROM = sql`
    FROM credit_notes cn
    LEFT JOIN return_receipts rr ON rr.credit_note_id = cn.id
    LEFT JOIN counter_returns cr ON cr.credit_note_id = cn.id
    LEFT JOIN LATERAL (SELECT d.customer_name FROM invoice_documents d WHERE d.order_id = cn.source_id AND d.customer_name <> '' ORDER BY d.created_at LIMIT 1) inv ON TRUE
    CROSS JOIN LATERAL (SELECT (coalesce(rr.status, 'none') IN ('none', 'confirmed', 'rejected') AND coalesce(cr.status, 'completed') IN ('completed', 'credited')) AS finished) done`;

  async page(companyId: string, f: SalesReturnFilter): Promise<{ rows: SalesReturnRow[]; nextCursor: string | null }> {
    const after = typeof f.cursor === 'string' && f.cursor !== '' ? decodeCursor(f.cursor) : null;
    const found = await this.db.execute<Raw>(sql`
      SELECT cn.id::text AS id, cn.credit_note_no, cn.created_at::text AS key, cn.created_at::text AS at, cn.module, cn.source_id AS order_id, cn.source_ref AS order_number,
             inv.customer_name, cn.currency, cn.total_amount::text AS amount, cn.reason_code, cn.reason_note,
             coalesce(rr.status, 'none') AS goods, rr.id::text AS receipt_id, rr.number AS receipt_number,
             (SELECT string_agg(DISTINCT c.condition, ',') FROM return_receipt_confirmations c WHERE c.receipt_id = rr.id) AS conditions,
             (SELECT string_agg(DISTINCT c.disposition, ',') FROM return_receipt_confirmations c WHERE c.receipt_id = rr.id) AS dispositions,
             cr.status AS refund, done.finished
      ${SalesReturnsRegister.FROM}
      WHERE ${this.where(companyId, f)}
        ${after === null ? sql`` : sql`AND (cn.created_at, cn.id) < (${after.k}::timestamptz, ${after.id}::uuid)`}
      ORDER BY cn.created_at DESC, cn.id DESC
      LIMIT ${PAGE_SIZE + 1}`);
    const page = pageOf([...found], PAGE_SIZE, (r) => ({ k: r.key, id: r.id }));
    return {
      rows: page.rows.map((r) => ({
        id: r.id,
        creditNoteNo: r.credit_note_no,
        at: r.at,
        module: r.module,
        orderId: r.order_id,
        orderNumber: r.order_number,
        customerName: r.customer_name ?? '',
        currency: r.currency,
        amount: Number(r.amount),
        reasonCode: r.reason_code,
        reasonNote: r.reason_note,
        goods: r.goods,
        returnReceiptId: r.receipt_id,
        returnReceiptNumber: r.receipt_number,
        conditions: words(r.conditions),
        dispositions: words(r.dispositions),
        refund: r.refund,
        finished: r.finished,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** What the filter adds up to (the whole period, not one page): how many, how much, how many came back damaged, how many are still open. */
  async totals(companyId: string, f: SalesReturnFilter): Promise<SalesReturnTotals> {
    const [row] = await this.db.execute<{ n: number; amount: string; damaged: number; open: number }>(sql`
      SELECT count(*)::int AS n, coalesce(sum(cn.total_amount), 0)::text AS amount,
             count(*) FILTER (WHERE cn.reason_code = 'damaged_goods' OR EXISTS (SELECT 1 FROM return_receipt_confirmations c WHERE c.receipt_id = rr.id AND c.condition <> 'good'))::int AS damaged,
             count(*) FILTER (WHERE NOT done.finished)::int AS open
      ${SalesReturnsRegister.FROM}
      WHERE ${this.where(companyId, { ...f, status: 'all', query: f.query })}`);
    return { count: row?.n ?? 0, amount: Number(row?.amount ?? 0), damagedCount: row?.damaged ?? 0, open: row?.open ?? 0 };
  }
}
