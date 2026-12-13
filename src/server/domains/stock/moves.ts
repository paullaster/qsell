import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';
import { isMoveKind, roundQty } from '@/lib/stock-moves';

export const MOVES_PAGE = 30;

export interface StockMove {
  id: string;
  /** The moment it was posted, as an ISO instant. */
  postedAt: string;
  /** The order number for a sale; otherwise the number the movement was made under (purchase order, adjustment, count). */
  documentNo: string;
  entryType: string;
  /** Signed: stock in is positive, out is negative. */
  quantity: number;
  unit: string;
  /** The stock of the item right after this movement. */
  stockAfter: number;
  /** For a sale: what the order still has to take out, as of this movement. Null when nothing is left or it is not a sale. */
  remaining: number | null;
  customer: string | null;
  branch: string | null;
  location: string | null;
  /** For a sale: the price the item was sold at, and what the quantity moved comes to at that price. */
  unitPrice: number | null;
  salesAmount: number | null;
  itemNo: string;
  itemName: string;
  vehicleNo: string | null;
  projectCode: string | null;
  actor: string;
  note: string;
}

export interface MoveFilters {
  query?: string;
  kind?: string;
  /** Business dates, YYYY-MM-DD. */
  from?: string;
  to?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (d: string | undefined): d is string =>
  d !== undefined && DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

interface Row extends Record<string, unknown> {
  id: string;
  posted_at: string;
  created_key: string;
  product_name: string;
  change_amount: string;
  new_stock: string;
  change_type: string;
  reference_id: string;
  actor: string;
  note: string;
  sku: string | null;
  unit: string | null;
  order_number: string | null;
  customer_name: string | null;
  ordered_qty: string | null;
  ordered_amount: string | null;
  issued_qty: string | null;
  location_name: string | null;
  branch_name: string | null;
  order_branch_name: string | null;
  vehicle_no: string | null;
}

const present = (v: string | null | undefined): string | null =>
  v === null || v === undefined || v.trim() === '' ? null : v;

/**
 * The stock moves, newest first, a page at a time. Each movement of the stock journal is read with what is known about it: the order
 * it belongs to (number, customer, what the order asked for and had taken out so far), the item, the place it happened (from the
 * location ledger where that has it, else the company's main location, which is where stock is kept until it is kept place by place),
 * and, for a sale that went out on a delivery run, the vehicle of that run. The project has no source yet. Nothing here writes.
 */
export async function listStockMoves(
  db: DrizzleDb,
  companyId: string,
  filters: MoveFilters,
  cursor: string | null,
): Promise<{ rows: StockMove[]; nextCursor: string | null }> {
  const after = cursor === null || cursor === '' ? null : decodeCursor(cursor);
  const tz = businessTimeZone();
  const text = (filters.query ?? '').trim().slice(0, 100);
  const pattern = text === '' ? null : `%${escapeLike(text)}%`;
  const kind = isMoveKind(filters.kind) ? filters.kind : null;

  const where = [
    sql`TRUE`,
    kind === null ? sql`TRUE` : sql`m.change_type = ${kind}`,
    validDate(filters.from)
      ? sql`m.created_at >= (${filters.from}::date)::timestamp AT TIME ZONE ${tz}`
      : sql`TRUE`,
    validDate(filters.to)
      ? sql`m.created_at < ((${filters.to}::date) + 1)::timestamp AT TIME ZONE ${tz}`
      : sql`TRUE`,
    pattern === null
      ? sql`TRUE`
      : sql`(m.product_name ILIKE ${pattern} OR p.sku ILIKE ${pattern} OR p.stock_code ILIKE ${pattern} OR m.reference_id ILIKE ${pattern} OR o.order_number ILIKE ${pattern} OR o.customer_name ILIKE ${pattern})`,
    after === null ? sql`TRUE` : sql`(m.created_at, m.id) < (${after.k}::timestamptz, ${after.id})`,
  ];

  const result = await db.execute<Row>(sql`
    WITH page AS (
      SELECT m.id, m.created_at, m.product_id, m.product_name, m.change_amount, m.new_stock, m.change_type, m.reference_id, m.actor, m.note,
             to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key
      FROM inventory_movements m
      LEFT JOIN products p ON p.id = m.product_id
      LEFT JOIN orders o ON o.id = m.reference_id
      WHERE ${sql.join(where, sql` AND `)}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ${MOVES_PAGE + 1}
    )
    SELECT page.id, page.created_key AS posted_at, page.created_key, page.product_name, page.change_amount, page.new_stock, page.change_type,
           page.reference_id, page.actor, page.note,
           p.sku, (SELECT u.code FROM units_of_measure u WHERE u.id = p.base_unit_id) AS unit,
           o.order_number, o.customer_name, s.qty AS ordered_qty, s.amount AS ordered_amount, iss.qty AS issued_qty,
           loc.name AS location_name, br.name AS branch_name, obr.name AS order_branch_name,
           run.vehicle AS vehicle_no
    FROM page
    LEFT JOIN products p ON p.id = page.product_id
    LEFT JOIN orders o ON o.id = page.reference_id
    LEFT JOIN LATERAL (
      SELECT sum(oi.quantity) AS qty, sum(oi.total_price) AS amount FROM order_items oi
      WHERE oi.order_id = o.id AND oi.product_id = page.product_id AND NOT oi.is_gift
    ) s ON o.id IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT sum(-m2.change_amount) AS qty FROM inventory_movements m2
      WHERE m2.reference_id = o.id AND m2.product_id = page.product_id AND m2.change_type = 'order_fulfillment'
        AND (m2.created_at, m2.id) <= (page.created_at, page.id)
    ) iss ON o.id IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT NULLIF(btrim(r.vehicle), '') AS vehicle FROM deliveries d
      JOIN delivery_run_stops st ON st.delivery_id = d.id
      JOIN delivery_runs r ON r.id = st.run_id
      WHERE d.order_id = o.id AND NULLIF(btrim(r.vehicle), '') IS NOT NULL
      ORDER BY st.added_at DESC LIMIT 1
    ) run ON o.id IS NOT NULL AND page.change_type = 'order_fulfillment'
    LEFT JOIN stock_movements sm ON sm.legacy_movement_id = page.id
    LEFT JOIN stock_locations loc ON loc.id = sm.location_id
    LEFT JOIN branches br ON br.id = loc.branch_id
    LEFT JOIN branches obr ON obr.id = o.branch_id
    ORDER BY page.created_at DESC, page.id DESC
  `);
  const all = [...result];

  const [main] = [
    ...(await db.execute<{ name: string; branch_name: string | null }>(sql`
      SELECT l.name, b.name AS branch_name FROM stock_locations l LEFT JOIN branches b ON b.id = l.branch_id
      WHERE l.company_id = ${companyId}::uuid AND l.is_default AND l.is_active LIMIT 1`)),
  ];

  const page = all.slice(0, MOVES_PAGE);
  const rows = page.map((r): StockMove => {
    const change = Number(r.change_amount);
    const isSale = r.change_type === 'order_fulfillment' && r.order_number !== null;
    const ordered = r.ordered_qty === null ? 0 : Number(r.ordered_qty);
    const unitPrice =
      isSale && ordered > 0 && r.ordered_amount !== null
        ? Math.round((Number(r.ordered_amount) / ordered) * 100) / 100
        : null;
    const left = isSale ? roundQty(ordered - Number(r.issued_qty ?? 0)) : 0;
    const known = r.location_name !== null;
    return {
      id: r.id,
      postedAt: r.posted_at,
      documentNo: r.order_number ?? r.reference_id,
      entryType: r.change_type,
      quantity: roundQty(change),
      unit: r.unit ?? '',
      stockAfter: roundQty(Number(r.new_stock)),
      remaining: left > 0 ? left : null,
      customer: isSale ? present(r.customer_name) : null,
      branch: present(known ? r.branch_name : (r.order_branch_name ?? main?.branch_name)),
      location: present(known ? r.location_name : main?.name),
      unitPrice,
      salesAmount:
        isSale && unitPrice !== null ? Math.round(Math.abs(change) * unitPrice * 100) / 100 : null,
      itemNo: r.sku ?? '',
      itemName: r.product_name,
      vehicleNo: present(r.vehicle_no),
      projectCode: null,
      actor: r.actor,
      note: r.note,
    };
  });
  const last = page.at(-1);
  return {
    rows,
    nextCursor:
      all.length > MOVES_PAGE && last !== undefined
        ? encodeCursor({ k: last.created_key, id: last.id })
        : null,
  };
}
