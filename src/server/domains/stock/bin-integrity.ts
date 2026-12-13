import { desc, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { stockBinChecks } from '@/server/db/drizzle/schema';
import { unitDisagreements } from './handling-unit-lines';
import { businessDate } from '@/server/kernel/numbering/business-date';

export interface BinFinding {
  /** Which rule was broken: I1 to I6, or the name of an extra check. */
  code: string;
  /** What is wrong, in words a person can act on. */
  text: string;
  keys: Record<string, string | number>;
}

export interface BinCheckView {
  at: string;
  trigger: string;
  ok: boolean;
  ranBy: string | null;
  findings: BinFinding[];
}

/** Hours a list may stay open before it is reported as stuck. */
export const STUCK_LIST_HOURS = 48;
const SAMPLE = 25;

/**
 * Proves the bin ledgers agree with the location ledgers and with each other (the six invariants of design §4.8) and looks for the
 * things that quietly go wrong (expired stock still for sale, lists that never finish, codes that differ only by case). Nothing is
 * fixed here: a correction is a document with a reason. Design: docs/architecture/bins-and-putaway.md §13.3.
 */
export class BinIntegrityService {
  constructor(private readonly db: DrizzleDb) {}

  /** Every rule, over the whole company, or over one location. */
  async check(companyId: string, locationId?: string): Promise<BinFinding[]> {
    const today = businessDate();
    const only = (column: string) => (locationId === undefined ? sql`` : sql`AND ${sql.raw(column)} = ${locationId}::uuid`);
    const q = async <T>(query: ReturnType<typeof sql>): Promise<T[]> => [...(await this.db.execute(query))] as T[];
    const out: BinFinding[] = [];

    const i1 = await q<{ code: string; product_id: string; bins: string; loc: string }>(sql`
      SELECT l.code, coalesce(sb.product_id, bal.product_id) AS product_id, coalesce(sb.on_hand, 0)::text AS bins, coalesce(bal.on_hand, 0)::text AS loc
        FROM (SELECT location_id, product_id, sum(on_hand) AS on_hand FROM stock_bin_balances WHERE company_id = ${companyId}::uuid ${only('location_id')} GROUP BY 1, 2) sb
        FULL JOIN (SELECT b.location_id, b.product_id, sum(b.on_hand) AS on_hand FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
                    WHERE l.company_id = ${companyId}::uuid AND l.bin_mode <> 'off' ${only('l.id')} GROUP BY 1, 2) bal USING (location_id, product_id)
        JOIN stock_locations l ON l.id = coalesce(sb.location_id, bal.location_id)
       WHERE coalesce(sb.on_hand, 0) <> coalesce(bal.on_hand, 0)
       ORDER BY l.code, 2 LIMIT ${SAMPLE}`);
    for (const r of i1) out.push({ code: 'I1', text: `${r.code}: the bins hold ${r.bins} of ${r.product_id} but the location holds ${r.loc}.`, keys: { location: r.code, product: r.product_id } });

    const i2 = await q<{ bin: string; product_id: string; moved: string; held: string }>(sql`
      WITH m AS (SELECT bin_id, product_id, coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid) AS lot, sum(quantity) AS q
                   FROM stock_bin_movements WHERE company_id = ${companyId}::uuid ${only('location_id')} GROUP BY 1, 2, 3),
           b AS (SELECT bin_id, product_id, coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid) AS lot, on_hand
                   FROM stock_bin_balances WHERE company_id = ${companyId}::uuid ${only('location_id')})
      SELECT sb.full_code AS bin, coalesce(m.product_id, b.product_id) AS product_id, coalesce(m.q, 0)::text AS moved, coalesce(b.on_hand, 0)::text AS held
        FROM m FULL JOIN b ON b.bin_id = m.bin_id AND b.product_id = m.product_id AND b.lot = m.lot
        JOIN stock_bins sb ON sb.id = coalesce(m.bin_id, b.bin_id)
       WHERE coalesce(m.q, 0) <> coalesce(b.on_hand, 0)
       ORDER BY 1, 2 LIMIT ${SAMPLE}`);
    for (const r of i2) out.push({ code: 'I2', text: `${r.bin}: the ledger of moves adds up to ${r.moved} of ${r.product_id} but the bin holds ${r.held}.`, keys: { bin: r.bin, product: r.product_id } });

    const i3 = await q<{ code: string; product_id: string; location_figure: string; bin_figure: string }>(sql`
      SELECT l.code, coalesce(bal.product_id, sb.product_id) AS product_id, coalesce(bal.u, 0)::text AS location_figure, coalesce(sb.u, 0)::text AS bin_figure
        FROM (SELECT b.location_id, b.product_id, sum(b.unavailable) AS u FROM stock_balances b JOIN stock_locations l ON l.id = b.location_id
               WHERE l.company_id = ${companyId}::uuid AND l.bin_mode <> 'off' ${only('l.id')} GROUP BY 1, 2) bal
        FULL JOIN (SELECT location_id, product_id, sum(on_hand) AS u FROM stock_bin_balances WHERE company_id = ${companyId}::uuid AND unavailable ${only('location_id')} GROUP BY 1, 2) sb
          USING (location_id, product_id)
        JOIN stock_locations l ON l.id = coalesce(bal.location_id, sb.location_id)
       WHERE coalesce(bal.u, 0) <> coalesce(sb.u, 0)
       ORDER BY 1, 2 LIMIT ${SAMPLE}`);
    for (const r of i3) out.push({ code: 'I3', text: `${r.code}: ${r.location_figure} of ${r.product_id} is counted as not for sale, but the bins that are not for sale hold ${r.bin_figure}.`, keys: { location: r.code, product: r.product_id } });

    // What a task holds on its bin row: all of an open pick, and what was picked but has not yet left for a pick that is done or short.
    const i4 = await q<{ bin: string; product_id: string; allocated: string; held: string }>(sql`
      WITH t AS (
        SELECT from_bin_id AS bin_id, product_id, coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid) AS lot,
               sum(CASE WHEN t.state = 'open' THEN quantity - quantity_done ELSE 0 END + (quantity_done - quantity_issued)) AS held
          FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id
         WHERE t.company_id = ${companyId}::uuid AND l.kind = 'pick' AND t.state <> 'cancelled' AND l.state <> 'cancelled' AND t.from_bin_id IS NOT NULL ${only('l.location_id')}
         GROUP BY 1, 2, 3),
        b AS (SELECT bin_id, product_id, coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid) AS lot, allocated
                FROM stock_bin_balances WHERE company_id = ${companyId}::uuid ${only('location_id')})
      SELECT sb.full_code AS bin, coalesce(b.product_id, t.product_id) AS product_id, coalesce(b.allocated, 0)::text AS allocated, coalesce(t.held, 0)::text AS held
        FROM b FULL JOIN t ON t.bin_id = b.bin_id AND t.product_id = b.product_id AND t.lot = b.lot
        JOIN stock_bins sb ON sb.id = coalesce(b.bin_id, t.bin_id)
       WHERE coalesce(b.allocated, 0) <> coalesce(t.held, 0)
       ORDER BY 1, 2 LIMIT ${SAMPLE}`);
    for (const r of i4) out.push({ code: 'I4', text: `${r.bin}: ${r.allocated} of ${r.product_id} is held for picking, but the open picks add up to ${r.held}.`, keys: { bin: r.bin, product: r.product_id } });

    const i6a = await q<{ bin: string; stock: string }>(sql`
      SELECT b.full_code AS bin, sum(bb.on_hand)::text AS stock FROM stock_bin_balances bb JOIN stock_bins b ON b.id = bb.bin_id
       WHERE bb.company_id = ${companyId}::uuid AND bb.on_hand > 0 AND (NOT b.is_leaf OR NOT b.is_active) ${only('bb.location_id')} GROUP BY 1 ORDER BY 1 LIMIT ${SAMPLE}`);
    for (const r of i6a) out.push({ code: 'I6', text: `${r.bin} holds ${r.stock} but it is a container or has been retired.`, keys: { bin: r.bin } });

    const expired = await q<{ bin: string; product_id: string; on_hand: string; expires_on: string }>(sql`
      SELECT b.full_code AS bin, bb.product_id, bb.on_hand::text, bb.expires_on::text
        FROM stock_bin_balances bb JOIN stock_bins b ON b.id = bb.bin_id
       WHERE bb.company_id = ${companyId}::uuid AND bb.on_hand > 0 AND NOT bb.unavailable AND bb.expires_on < ${today}::date ${only('bb.location_id')}
       ORDER BY bb.expires_on LIMIT ${SAMPLE}`);
    for (const r of expired) out.push({ code: 'expired_for_sale', text: `${r.bin} holds ${r.on_hand} of ${r.product_id} that expired on ${r.expires_on} and is still counted as for sale.`, keys: { bin: r.bin, product: r.product_id } });

    const stuck = await q<{ number: string; kind: string; hours: number }>(sql`
      SELECT number, kind, (extract(epoch FROM now() - created_at) / 3600)::int AS hours FROM stock_task_lists
       WHERE company_id = ${companyId}::uuid ${only('location_id')} AND state IN ('open','assigned','in_progress') AND created_at < now() - make_interval(hours => ${STUCK_LIST_HOURS}::int)
       ORDER BY created_at LIMIT ${SAMPLE}`);
    for (const r of stuck) out.push({ code: 'list_stuck', text: `${r.number} has been open for ${String(r.hours)} hours.`, keys: { list: r.number } });

    const dup = await q<{ code: string; full: string; n: number }>(sql`
      SELECT l.code, lower(b.full_code) AS full, count(*)::int AS n FROM stock_bins b JOIN stock_locations l ON l.id = b.location_id
       WHERE b.company_id = ${companyId}::uuid ${only('b.location_id')} GROUP BY 1, 2 HAVING count(*) > 1 ORDER BY 1, 2 LIMIT ${SAMPLE}`);
    for (const r of dup) out.push({ code: 'duplicate_code', text: `${r.code}: ${String(r.n)} places have the code ${r.full}, differing only by capital letters.`, keys: { location: r.code, code: r.full } });
    for (const text of await unitDisagreements(this.db, companyId, locationId)) out.push({ code: 'PALLET', text, keys: {} });

    return out;
  }

  /** Runs the checks and keeps the result, so a screen can say when it last passed. */
  async run(companyId: string, trigger: 'manual' | 'nightly', actor: string | null): Promise<BinCheckView> {
    const findings = await this.check(companyId);
    const ok = findings.length === 0;
    const [row] = await this.db
      .insert(stockBinChecks)
      .values({ companyId, trigger, ok, findings: findings as unknown as Record<string, unknown>[], ranBy: actor })
      .returning();
    return { at: (row?.ranAt ?? new Date()).toISOString(), trigger, ok, ranBy: actor, findings };
  }

  async last(companyId: string): Promise<BinCheckView | null> {
    const [row] = await this.db.select().from(stockBinChecks).where(eq(stockBinChecks.companyId, companyId)).orderBy(desc(stockBinChecks.ranAt), desc(stockBinChecks.id)).limit(1);
    return row === undefined ? null : { at: row.ranAt.toISOString(), trigger: row.trigger, ok: row.ok, ranBy: row.ranBy, findings: row.findings as unknown as BinFinding[] };
  }
}
