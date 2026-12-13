import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { EXPIRY_BANDS, EXPIRY_BAND_WORDS, classifyVelocity, median, percentOf, slottingAdvice, type SpeedClass } from '@/lib/bins-reports';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { StockError } from './errors';
import { BIN_REPORT_CODES, BIN_REPORT_WORDS, isBinReportCode, type BinReportCode } from '@/lib/bins-report-words';

export { BIN_REPORT_CODES, BIN_REPORT_WORDS, isBinReportCode, type BinReportCode };

export type Cell = string | number | null;
export interface ReportColumn {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'money';
}
export interface BinReport {
  code: BinReportCode;
  title: string;
  question: string;
  columns: ReportColumn[];
  rows: Record<string, Cell>[];
  totals: Record<string, Cell> | null;
  /** What the figures are and what they leave out, in words. */
  notes: string[];
  truncated: boolean;
}

export interface BinReportParams {
  locationId?: string;
  from?: string;
  to?: string;
  group?: string;
  lotCode?: string;
  productId?: string;
  /** Used by the file download: a longer list than the screen shows. */
  exportAll?: boolean;
}

type Built = Omit<BinReport, 'code' | 'title' | 'question'>;
const LIMIT = 5000;
/** The middle of a list of minutes, to a tenth, or nothing when there are none. */
const medianMinutes = (minutes: readonly number[]): number | null => {
  const m = median(minutes);
  return m === null ? null : Math.round(m * 10) / 10;
};
/** What to say about slotting when there is nothing, or too little, to go on. */
const slottingHint = (picked: number, walks: number): string => {
  if (picked === 0) return 'Nothing was picked in this period, so there is nothing to advise.';
  return walks < 3 ? 'Give the bins a walking order (pick sequence) so near and far can be told apart.' : '';
};
/** The document a bin movement belongs to, in words: an order by its number, anything else by its kind and id. */
const documentWords = (e: { order_number: string | null; doc_type: string | null; doc_id: string | null }): string | null => {
  if (e.order_number !== null) return `Order ${e.order_number}`;
  return e.doc_type === null ? null : `${e.doc_type} ${e.doc_id ?? ''}`.trim();
};
/** A report cell as a number: text and empty cells count as nothing. */
const numberOf = (v: Cell | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (key: string, label: string): ReportColumn => ({ key, label, kind: 'text' });
const num = (key: string, label: string): ReportColumn => ({ key, label, kind: 'number' });
const money = (key: string, label: string): ReportColumn => ({ key, label, kind: 'money' });
const sum = (rows: Record<string, Cell>[], key: string): number => Math.round(rows.reduce((n, r) => n + (typeof r[key] === 'number' ? (r[key]) : 0), 0) * 1000) / 1000;

/**
 * The warehouse reports, each read straight from the bin and location ledgers, and each able to prove itself against them: stock by
 * bin adds up to the location's stock, and the value of expiring stock is at the product's cost. Nothing here changes anything.
 * Design: docs/architecture/bins-and-putaway.md §16.
 */
export class BinReportService {
  constructor(private readonly db: DrizzleDb) {}

  private async q<T>(query: ReturnType<typeof sql>): Promise<T[]> {
    return [...(await this.db.execute(query))] as T[];
  }

  private period(params: BinReportParams): { from: string; to: string } {
    const today = businessDate();
    const to = params.to !== undefined && DAY.test(params.to) ? params.to : today;
    const from = params.from !== undefined && DAY.test(params.from) ? params.from : new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
    if (from > to) throw new StockError('The first day is after the last day.', 'BAD_PERIOD');
    return { from, to };
  }

  async run(companyId: string, code: BinReportCode, params: BinReportParams = {}): Promise<BinReport> {
    const words = BIN_REPORT_WORDS[code];
    const base = { code, title: words.title, question: words.question };
    const built = await this.build(companyId, code, params);
    return { ...base, ...built };
  }

  private async build(companyId: string, code: BinReportCode, params: BinReportParams): Promise<Built> {
    if (params.locationId !== undefined && params.locationId !== '' && !UUID.test(params.locationId)) throw new StockError('That location could not be found.', 'NOT_FOUND');
    const loc = (column: string) => (params.locationId === undefined || params.locationId === '' ? sql`` : sql`AND ${sql.raw(column)} = ${params.locationId}::uuid`);
    switch (code) {
      case 'stock_by_bin':
        return await this.stockByBin(companyId, params, loc('sb.location_id'));
      case 'expiry_ageing':
        return await this.expiryAgeing(companyId, loc('sb.location_id'));
      case 'bin_utilisation':
        return await this.utilisation(companyId, loc('b.location_id'));
      case 'put_away_performance':
        return await this.putAwayPerformance(companyId, params, loc('l.location_id'));
      case 'pick_performance':
        return await this.pickPerformance(companyId, params, loc('l.location_id'));
      case 'count_accuracy':
        return await this.countAccuracy(companyId, params, loc('d.from_location_id'));
      case 'slotting':
        return await this.slotting(companyId, params, loc('bm.location_id'));
      case 'shrinkage':
        return await this.shrinkage(companyId, params, loc('bm.location_id'));
      case 'lot_trace':
        return await this.lotTrace(companyId, params);
      case 'putaway_overrides':
        return await this.putawayOverrides(companyId, params, loc('l.location_id'));
      case 'bin_ledger':
        return await this.binLedger(companyId, params, loc('bm.location_id'));
      case 'unsellable_stock':
        return await this.unsellable(companyId, loc('sb.location_id'));
      case 'idle_stock':
        return await this.idle(companyId, params, loc('sb.location_id'));
      case 'job_lists':
        return await this.jobLists(companyId, params, loc('l.location_id'));
    }
  }

  private async stockByBin(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const group = params.group === 'zone' || params.group === 'class' ? params.group : 'bin';
    if (group === 'bin') {
      const rows = await this.q<{ location: string; bin: string; name: string; sku: string; batch: string | null; expires_on: string | null; on_hand: number; unit: string | null; held: number; not_for_sale: number }>(sql`
        SELECT l.code AS location, b.full_code AS bin, p.name, p.sku, lt.code AS batch, um.code AS unit, sb.expires_on::text AS expires_on, sb.on_hand::float8 AS on_hand,
               sb.allocated::float8 AS held, (CASE WHEN sb.unavailable THEN sb.on_hand ELSE 0 END)::float8 AS not_for_sale
          FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id JOIN stock_locations l ON l.id = sb.location_id
          JOIN products p ON p.id = sb.product_id LEFT JOIN units_of_measure um ON um.id = p.base_unit_id LEFT JOIN stock_lots lt ON lt.id = sb.lot_id
         WHERE sb.company_id = ${companyId}::uuid AND sb.on_hand > 0 ${where}
         ORDER BY l.code, b.full_code, p.name, lt.code LIMIT ${LIMIT + 1}`);
      const shown = rows.slice(0, LIMIT).map((r) => ({ location: r.location, bin: r.bin === 'UNASSIGNED' ? 'Unassigned' : r.bin, product: r.name, sku: r.sku, batch: r.batch, expires: r.expires_on, on_hand: r.on_hand, held: r.held, not_for_sale: r.not_for_sale, unit: r.unit }));
      return { columns: [text('location', 'Location'), text('bin', 'Bin'), text('product', 'Product'), text('sku', 'SKU'), text('batch', 'Batch'), text('expires', 'Expires'), num('on_hand', 'On hand'), num('held', 'Held for picks'), num('not_for_sale', 'Not for sale'), text('unit', 'Unit')], rows: shown, totals: { location: 'Total', on_hand: sum(shown, 'on_hand'), held: sum(shown, 'held'), not_for_sale: sum(shown, 'not_for_sale') }, notes: ['Quantities are in each product\'s own unit. The total equals what the locations hold in bins.'], truncated: rows.length > LIMIT };
    }
    const key = group === 'zone' ? sql`split_part(b.path, '/', 1)` : sql`b.storage_class`;
    const rows = await this.q<{ location: string; grp: string; bins: number; products: number; on_hand: number; not_for_sale: number }>(sql`
      SELECT l.code AS location, ${key} AS grp, count(DISTINCT sb.bin_id)::int AS bins, count(DISTINCT sb.product_id)::int AS products,
             sum(sb.on_hand)::float8 AS on_hand, sum(CASE WHEN sb.unavailable THEN sb.on_hand ELSE 0 END)::float8 AS not_for_sale
        FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id JOIN stock_locations l ON l.id = sb.location_id
       WHERE sb.company_id = ${companyId}::uuid AND sb.on_hand > 0 ${where}
       GROUP BY l.code, ${key} ORDER BY l.code, ${key} LIMIT ${LIMIT}`);
    const label = group === 'zone' ? 'Zone' : 'Storage class';
    const shown = rows.map((r) => ({ location: r.location, group: r.grp, bins: r.bins, products: r.products, on_hand: r.on_hand, not_for_sale: r.not_for_sale }));
    return { columns: [text('location', 'Location'), text('group', label), num('bins', 'Bins in use'), num('products', 'Products'), num('on_hand', 'On hand'), num('not_for_sale', 'Not for sale')], rows: shown, totals: { location: 'Total', on_hand: sum(shown, 'on_hand'), not_for_sale: sum(shown, 'not_for_sale') }, notes: ['Products are counted once in each zone they appear in, so the products column is not a total.'], truncated: false };
  }

  private async expiryAgeing(companyId: string, where: ReturnType<typeof sql>): Promise<Built> {
    const today = businessDate();
    const band = sql`CASE WHEN sb.expires_on IS NULL THEN 'none' WHEN sb.expires_on < ${today}::date THEN 'expired' WHEN sb.expires_on <= ${today}::date + 30 THEN 'd30' WHEN sb.expires_on <= ${today}::date + 60 THEN 'd60' WHEN sb.expires_on <= ${today}::date + 90 THEN 'd90' ELSE 'later' END`;
    const rows = await this.q<{ category: string | null; band: string; qty: number; value: number }>(sql`
      SELECT c.name AS category, ${band} AS band, sum(sb.on_hand)::float8 AS qty, sum(sb.on_hand * p.cost_price)::float8 AS value
        FROM stock_bin_balances sb JOIN products p ON p.id = sb.product_id LEFT JOIN categories c ON c.id = p.category_id
       WHERE sb.company_id = ${companyId}::uuid AND sb.on_hand > 0 ${where}
       GROUP BY c.name, 2 ORDER BY c.name NULLS LAST LIMIT ${LIMIT}`);
    const byCat = new Map<string, Record<string, Cell>>();
    for (const r of rows) {
      const name = r.category ?? 'No category';
      const row = byCat.get(name) ?? { category: name, expired: 0, d30: 0, d60: 0, d90: 0, later: 0, none: 0, at_risk: 0 };
      row[r.band] = numberOf(row[r.band]) + r.qty;
      if (r.band === 'expired' || r.band === 'd30') row.at_risk = numberOf(row.at_risk) + r.value;
      byCat.set(name, row);
    }
    const shown = [...byCat.values()].map((r) => ({ ...r, at_risk: Math.round(Number(r.at_risk) * 100) / 100 }));
    const totals: Record<string, Cell> = { category: 'Total', at_risk: Math.round(sum(shown, 'at_risk') * 100) / 100 };
    for (const b of EXPIRY_BANDS) totals[b] = sum(shown, b);
    return {
      columns: [text('category', 'Category'), ...EXPIRY_BANDS.map((b) => num(b, EXPIRY_BAND_WORDS[b])), money('at_risk', 'Value expired or within 30 days')],
      rows: shown,
      totals,
      notes: ['Quantities are in each product\'s own unit. Value is at the product\'s cost price today. Only stock held in bins is counted.'],
      truncated: false,
    };
  }

  private async utilisation(companyId: string, where: ReturnType<typeof sql>): Promise<Built> {
    const rows = await this.q<{ location: string; zone: string; bins: number; empty: number; used: number; capacity: number | null; over: number }>(sql`
      WITH used AS (SELECT bin_id, sum(on_hand) AS q FROM stock_bin_balances WHERE company_id = ${companyId}::uuid GROUP BY bin_id)
      SELECT l.code AS location, split_part(b.path, '/', 1) AS zone, count(*)::int AS bins, count(*) FILTER (WHERE coalesce(u.q, 0) = 0)::int AS empty,
             coalesce(sum(u.q), 0)::float8 AS used,
             sum(b.capacity_units) FILTER (WHERE b.capacity_units IS NOT NULL)::float8 AS capacity,
             count(*) FILTER (WHERE b.capacity_units IS NOT NULL AND coalesce(u.q, 0) > b.capacity_units)::int AS over
        FROM stock_bins b JOIN stock_locations l ON l.id = b.location_id LEFT JOIN used u ON u.bin_id = b.id
       WHERE b.company_id = ${companyId}::uuid AND b.is_leaf AND b.is_active AND NOT b.is_system ${where}
       GROUP BY l.code, 2 ORDER BY l.code, 2 LIMIT ${LIMIT}`);
    const shown = rows.map((r) => ({ location: r.location, zone: r.zone, bins: r.bins, empty: r.empty, used: r.used, capacity: r.capacity, full_pct: r.capacity === null ? null : percentOf(r.used, r.capacity), over: r.over }));
    return {
      columns: [text('location', 'Location'), text('zone', 'Zone'), num('bins', 'Bins'), num('empty', 'Empty bins'), num('used', 'Units held'), num('capacity', 'Capacity in units'), num('full_pct', '% of capacity'), num('over', 'Over capacity')],
      rows: shown,
      totals: { location: 'Total', bins: sum(shown, 'bins'), empty: sum(shown, 'empty'), used: sum(shown, 'used'), over: sum(shown, 'over') },
      notes: ['Capacity is counted only for bins that have a capacity in units. A bin over its capacity is left out when goods are put away.'],
      truncated: false,
    };
  }

  private async putAwayPerformance(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const rows = await this.q<{ who: string | null; jobs: number; units: number; minutes: number[]; changed: number; short: number }>(sql`
      SELECT coalesce(u.name, t.done_by) AS who, count(*)::int AS jobs, sum(t.quantity_done)::float8 AS units,
             array_agg(extract(epoch FROM (t.done_at - l.created_at)) / 60)::float8[] AS minutes,
             count(*) FILTER (WHERE t.override_reason IS NOT NULL)::int AS changed, count(*) FILTER (WHERE t.state = 'short')::int AS short
        FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id LEFT JOIN users u ON u.id::text = t.done_by
       WHERE t.company_id = ${companyId}::uuid AND l.kind = 'put_away' AND t.state IN ('done','short') AND t.done_at >= ${from}::date AND t.done_at < ${to}::date + 1 ${where}
       GROUP BY 1 ORDER BY jobs DESC LIMIT ${LIMIT}`);
    const shown = rows.map((r) => ({ person: r.who ?? 'Unknown', jobs: r.jobs, units: r.units, median_minutes: medianMinutes(r.minutes), other_bin: r.changed, other_bin_pct: percentOf(r.changed, r.jobs), short: r.short }));
    const jobs = sum(shown, 'jobs');
    const changed = sum(shown, 'other_bin');
    return {
      columns: [text('person', 'Person'), num('jobs', 'Jobs'), num('units', 'Units'), num('median_minutes', 'Median minutes from list to done'), num('other_bin', 'Put in another bin'), num('other_bin_pct', '% put in another bin'), num('short', 'Less than asked')],
      rows: shown,
      totals: { person: 'Total', jobs, units: sum(shown, 'units'), other_bin: changed, other_bin_pct: percentOf(changed, jobs), short: sum(shown, 'short') },
      notes: [`Jobs done from ${from} to ${to}. A high share put in another bin shows where the put-away rules do not match how people work.`],
      truncated: false,
    };
  }

  private async pickPerformance(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const rows = await this.q<{ who: string | null; lines: number; units: number; short_lines: number; lists: number; hours: number | null }>(sql`
      WITH days AS (
        SELECT t.done_by, (t.done_at AT TIME ZONE 'UTC')::date AS d, extract(epoch FROM max(t.done_at) - min(t.done_at)) / 3600 AS h
          FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id
         WHERE t.company_id = ${companyId}::uuid AND l.kind = 'pick' AND t.state IN ('done','short') AND t.done_at >= ${from}::date AND t.done_at < ${to}::date + 1 ${where}
         GROUP BY 1, 2)
      SELECT coalesce(u.name, t.done_by) AS who, count(*)::int AS lines, sum(t.quantity_done)::float8 AS units, count(*) FILTER (WHERE t.state = 'short')::int AS short_lines,
             count(DISTINCT t.list_id)::int AS lists, (SELECT sum(h) FROM days WHERE days.done_by = t.done_by)::float8 AS hours
        FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id LEFT JOIN users u ON u.id::text = t.done_by
       WHERE t.company_id = ${companyId}::uuid AND l.kind = 'pick' AND t.state IN ('done','short') AND t.done_at >= ${from}::date AND t.done_at < ${to}::date + 1 ${where}
       GROUP BY t.done_by, u.name ORDER BY lines DESC LIMIT ${LIMIT}`);
    const shown = rows.map((r) => ({ person: r.who ?? 'Unknown', lists: r.lists, lines: r.lines, units: r.units, short_lines: r.short_lines, short_pct: percentOf(r.short_lines, r.lines), per_hour: r.hours !== null && r.hours > 0 ? Math.round((r.lines / r.hours) * 10) / 10 : null }));
    return {
      columns: [text('person', 'Person'), num('lists', 'Lists'), num('lines', 'Lines picked'), num('units', 'Units'), num('short_lines', 'Short lines'), num('short_pct', '% short'), num('per_hour', 'Lines per hour')],
      rows: shown,
      totals: { person: 'Total', lists: sum(shown, 'lists'), lines: sum(shown, 'lines'), units: sum(shown, 'units'), short_lines: sum(shown, 'short_lines'), short_pct: percentOf(sum(shown, 'short_lines'), sum(shown, 'lines')) },
      notes: [`Picks confirmed from ${from} to ${to}. Lines per hour uses the time between a person's first and last pick on each day, so it is blank for a day with one pick.`],
      truncated: false,
    };
  }

  private async countAccuracy(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const group = params.group === 'person' || params.group === 'product' ? params.group : 'bin';
    const keys = { person: sql`coalesce(u.name, dl.counted_by)`, product: sql`p.name`, bin: sql`coalesce(b.full_code, 'By product')` };
    const key = keys[group];
    const rows = await this.q<{ k: string | null; lines: number; off: number; net: number; abs: number }>(sql`
      SELECT ${key} AS k, count(*)::int AS lines, count(*) FILTER (WHERE coalesce(dl.variance_quantity, 0) <> 0)::int AS off,
             coalesce(sum(dl.variance_quantity), 0)::float8 AS net, coalesce(sum(abs(dl.variance_quantity)), 0)::float8 AS abs
        FROM stock_document_lines dl JOIN stock_documents d ON d.id = dl.document_id AND d.kind = 'count' AND d.state = 'posted'
        JOIN products p ON p.id = dl.product_id LEFT JOIN stock_bins b ON b.id = dl.bin_id LEFT JOIN users u ON u.id::text = dl.counted_by
       WHERE d.company_id = ${companyId}::uuid AND dl.counted_quantity IS NOT NULL AND d.posted_at >= ${from}::date AND d.posted_at < ${to}::date + 1 ${where}
       GROUP BY 1 ORDER BY abs DESC, k LIMIT ${LIMIT}`);
    const label = { person: 'Counter', product: 'Product', bin: 'Bin' }[group];
    const shown = rows.map((r) => ({ name: r.k ?? 'Unknown', lines: r.lines, with_difference: r.off, accuracy_pct: percentOf(r.lines - r.off, r.lines), net: r.net, absolute: r.abs }));
    const lines = sum(shown, 'lines');
    const off = sum(shown, 'with_difference');
    return {
      columns: [text('name', label), num('lines', 'Lines counted'), num('with_difference', 'Lines with a difference'), num('accuracy_pct', '% exact'), num('net', 'Net difference'), num('absolute', 'Difference, ignoring sign')],
      rows: shown,
      totals: { name: 'Total', lines, with_difference: off, accuracy_pct: percentOf(lines - off, lines), net: sum(shown, 'net'), absolute: sum(shown, 'absolute') },
      notes: [`Counts posted from ${from} to ${to}, most-corrected first. Differences are in each product's own unit, so they are summed here only to rank.`],
      truncated: false,
    };
  }

  private async slotting(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const picks = await this.q<{ product_id: string; name: string; lines: number; speed: SpeedClass | null; seq: number | null; bin: string | null }>(sql`
      WITH picked AS (
        SELECT bm.product_id, count(*)::int AS lines FROM stock_bin_movements bm
         WHERE bm.company_id = ${companyId}::uuid AND bm.kind = 'issue' AND bm.occurred_at >= ${from}::date AND bm.occurred_at < ${to}::date + 1 ${where}
         GROUP BY 1),
      home AS (
        SELECT DISTINCT ON (x.product_id) x.product_id, b.pick_sequence AS seq, b.full_code AS bin
          FROM (SELECT product_id, bin_id, 0 AS rank, 0::numeric AS q FROM stock_bin_assignments WHERE company_id = ${companyId}::uuid AND role = 'pick_face'
                UNION ALL SELECT product_id, bin_id, 1, -sum(on_hand) FROM stock_bin_balances WHERE company_id = ${companyId}::uuid AND on_hand > 0 GROUP BY product_id, bin_id) x
          JOIN stock_bins b ON b.id = x.bin_id AND NOT b.is_system
         ORDER BY x.product_id, x.rank, x.q)
      SELECT p.id AS product_id, p.name, pk.lines, p.velocity_class AS speed, h.seq, h.bin
        FROM picked pk JOIN products p ON p.id = pk.product_id LEFT JOIN home h ON h.product_id = p.id
       ORDER BY pk.lines DESC, p.name LIMIT ${LIMIT}`);
    const derived = classifyVelocity(picks.map((p) => ({ productId: p.product_id, lines: p.lines })));
    const seqs = await this.q<{ seq: number }>(sql`SELECT DISTINCT pick_sequence AS seq FROM stock_bins WHERE company_id = ${companyId}::uuid AND is_leaf AND is_active AND NOT is_system AND pick_sequence IS NOT NULL`);
    const advice = slottingAdvice(picks.map((p) => ({ productId: p.product_id, name: p.name, speed: p.speed ?? derived.get(p.product_id) ?? null, lines: p.lines, pickSequence: p.seq, binCode: p.bin })), seqs.map((s) => s.seq));
    const shown = advice.map((a) => ({ product: a.name, bin: a.binCode, lines: a.lines, suggestion: a.advice === 'move_closer' ? 'Move closer to dispatch' : 'Move further from dispatch', why: a.why }));
    return {
      columns: [text('product', 'Product'), text('bin', 'Where it is now'), num('lines', 'Times picked'), text('suggestion', 'Suggestion'), text('why', 'Why')],
      rows: shown,
      totals: null,
      notes: [`Picks from ${from} to ${to}. These are suggestions only; people decide the layout. Re-slot fast sellers monthly and the rest quarterly.`, slottingHint(picks.length, seqs.length)].filter((x) => x !== ''),
      truncated: false,
    };
  }

  private async shrinkage(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const rows = await this.q<{ bin: string; who: string | null; kind: string; lines: number; units: number; value: number }>(sql`
      SELECT b.full_code AS bin, coalesce(u.name, bm.actor_id) AS who, bm.kind, count(*)::int AS lines, sum(-bm.quantity)::float8 AS units, sum(-bm.quantity * p.cost_price)::float8 AS value
        FROM stock_bin_movements bm JOIN stock_bins b ON b.id = bm.bin_id JOIN products p ON p.id = bm.product_id LEFT JOIN users u ON u.id::text = bm.actor_id
       WHERE bm.company_id = ${companyId}::uuid AND bm.kind IN ('count_variance','adjust') AND bm.quantity < 0 AND bm.occurred_at >= ${from}::date AND bm.occurred_at < ${to}::date + 1 ${where}
       GROUP BY 1, 2, 3 ORDER BY value DESC, 1 LIMIT ${LIMIT}`);
    const shown = rows.map((r) => ({ bin: r.bin === 'UNASSIGNED' ? 'Unassigned' : r.bin, person: r.who ?? 'The system', because: r.kind === 'count_variance' ? 'A count found less' : 'Written down', lines: r.lines, units: r.units, value: Math.round(r.value * 100) / 100 }));
    return {
      columns: [text('bin', 'Bin'), text('person', 'Person'), text('because', 'Because'), num('lines', 'Lines'), num('units', 'Units'), money('value', 'Value at cost')],
      rows: shown,
      totals: { bin: 'Total', lines: sum(shown, 'lines'), units: sum(shown, 'units'), value: Math.round(sum(shown, 'value') * 100) / 100 },
      notes: [`Stock taken off by counts and write-downs from ${from} to ${to}. The person is whoever posted it; a count posted by a job shows as the system.`],
      truncated: false,
    };
  }

  private async unsellable(companyId: string, where: ReturnType<typeof sql>): Promise<Built> {
    const today = businessDate();
    const why = sql`CASE WHEN lt.state = 'recalled' THEN 'Batch recalled' WHEN lt.state = 'hold' THEN 'Batch on hold' WHEN lt.state = 'expired' OR lt.expires_on < ${today}::date THEN 'Batch expired' WHEN bt.counts_as_available = false THEN 'Bin is not for sale' ELSE 'Held for a pick' END`;
    const rows = await this.q<{ location: string; bin: string; name: string; sku: string; batch: string | null; expires_on: string | null; why: string; units: number; unit: string | null; value: number }>(sql`
      SELECT l.code AS location, b.full_code AS bin, p.name, p.sku, lt.code AS batch, um.code AS unit, sb.expires_on::text AS expires_on, ${why} AS why,
             (CASE WHEN sb.unavailable THEN sb.on_hand ELSE sb.allocated END)::float8 AS units,
             ((CASE WHEN sb.unavailable THEN sb.on_hand ELSE sb.allocated END) * p.cost_price)::float8 AS value
        FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id JOIN stock_locations l ON l.id = sb.location_id
        LEFT JOIN stock_bin_types bt ON bt.id = b.bin_type_id JOIN products p ON p.id = sb.product_id LEFT JOIN units_of_measure um ON um.id = p.base_unit_id LEFT JOIN stock_lots lt ON lt.id = sb.lot_id
       WHERE sb.company_id = ${companyId}::uuid AND sb.on_hand > 0 AND (sb.unavailable OR sb.allocated > 0) ${where}
       ORDER BY value DESC, l.code, b.full_code LIMIT ${LIMIT + 1}`);
    const shown = rows.slice(0, LIMIT).map((r) => ({ location: r.location, bin: r.bin === 'UNASSIGNED' ? 'Unassigned' : r.bin, product: r.name, sku: r.sku, batch: r.batch, expires: r.expires_on, because: r.why, units: r.units, unit: r.unit, value: Math.round(r.value * 100) / 100 }));
    return {
      columns: [text('location', 'Location'), text('bin', 'Bin'), text('product', 'Product'), text('sku', 'SKU'), text('batch', 'Batch'), text('expires', 'Expires'), text('because', 'Because'), num('units', 'Quantity'), text('unit', 'Unit'), money('value', 'Value at cost')],
      rows: shown,
      totals: { location: 'Total', units: sum(shown, 'units'), value: Math.round(sum(shown, 'value') * 100) / 100 },
      notes: ['Stock in bins that is not for sale, or held for a pick that has not left yet. Units held for a pick are shown only for the part held, not the whole bin.'],
      truncated: rows.length > LIMIT,
    };
  }

  private async idle(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const days = [60, 90, 180, 365].includes(Number(params.group)) ? Number(params.group) : 90;
    const rows = await this.q<{ location: string; bin: string; name: string; sku: string; batch: string | null; on_hand: number; unit: string | null; value: number; days_idle: number; last_moved: string }>(sql`
      SELECT l.code AS location, b.full_code AS bin, p.name, p.sku, lt.code AS batch, um.code AS unit, sb.on_hand::float8 AS on_hand, (sb.on_hand * p.cost_price)::float8 AS value,
             (current_date - sb.last_moved_at::date)::int AS days_idle, sb.last_moved_at::date::text AS last_moved
        FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id JOIN stock_locations l ON l.id = sb.location_id
        JOIN products p ON p.id = sb.product_id LEFT JOIN units_of_measure um ON um.id = p.base_unit_id LEFT JOIN stock_lots lt ON lt.id = sb.lot_id
       WHERE sb.company_id = ${companyId}::uuid AND sb.on_hand > 0 AND b.is_system = false AND sb.last_moved_at < now() - make_interval(days => ${days}) ${where}
       ORDER BY value DESC, days_idle DESC LIMIT ${LIMIT + 1}`);
    const shown = rows.slice(0, LIMIT).map((r) => ({ location: r.location, bin: r.bin, product: r.name, sku: r.sku, batch: r.batch, last_moved: r.last_moved, days_idle: r.days_idle, on_hand: r.on_hand, unit: r.unit, value: Math.round(r.value * 100) / 100 }));
    return {
      columns: [text('location', 'Location'), text('bin', 'Bin'), text('product', 'Product'), text('sku', 'SKU'), text('batch', 'Batch'), text('last_moved', 'Last moved'), num('days_idle', 'Days idle'), num('on_hand', 'On hand'), text('unit', 'Unit'), money('value', 'Value at cost')],
      rows: shown,
      totals: { location: 'Total', on_hand: sum(shown, 'on_hand'), value: Math.round(sum(shown, 'value') * 100) / 100 },
      notes: [`Stock whose bin has had no receipt, issue or move for ${String(days)} days or more. The receiving and unassigned bins are left out: stock there is waiting, not idle.`],
      truncated: rows.length > LIMIT,
    };
  }

  private async jobLists(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const openOnly = params.group === 'open';
    const rows = await this.q<{ number: string; kind: string; location: string; state: string; who: string | null; priority: number; jobs: number; done: number; short: number; made: string; hours: number }>(sql`
      SELECT l.number, l.kind, loc.code AS location, l.state, coalesce(u.name, l.assignee_user_id) AS who, l.priority,
             count(t.id)::int AS jobs, count(t.id) FILTER (WHERE t.state IN ('done','short'))::int AS done, count(t.id) FILTER (WHERE t.state = 'short')::int AS short,
             l.created_at::text AS made, (extract(epoch FROM coalesce(l.finished_at, l.cancelled_at, now()) - l.created_at) / 3600)::float8 AS hours
        FROM stock_task_lists l JOIN stock_locations loc ON loc.id = l.location_id LEFT JOIN stock_tasks t ON t.list_id = l.id LEFT JOIN users u ON u.id::text = l.assignee_user_id
       WHERE l.company_id = ${companyId}::uuid AND l.created_at >= ${from}::date AND l.created_at < ${to}::date + 1 ${openOnly ? sql`AND l.state IN ('open','assigned','in_progress')` : sql``} ${where}
       GROUP BY l.id, loc.code, u.name ORDER BY l.created_at DESC LIMIT ${LIMIT + 1}`);
    const kinds: Record<string, string> = { put_away: 'Put away', pick: 'Pick', replenish: 'Refill', move: 'Move', count: 'Count' };
    const states: Record<string, string> = { open: 'Waiting', assigned: 'Given out', in_progress: 'In progress', done: 'Done', partly_done: 'Partly done', cancelled: 'Cancelled' };
    const shown = rows.slice(0, LIMIT).map((r) => ({ number: r.number, kind: kinds[r.kind] ?? r.kind, location: r.location, state: states[r.state] ?? r.state, person: r.who, priority: r.priority, jobs: r.jobs, done: r.done, short: r.short, made: r.made.slice(0, 16).replace('T', ' '), hours: Math.round(r.hours * 10) / 10 }));
    return {
      columns: [text('number', 'List'), text('kind', 'Kind'), text('location', 'Location'), text('state', 'State'), text('person', 'Given to'), num('priority', 'Priority'), num('jobs', 'Jobs'), num('done', 'Done'), num('short', 'Short'), text('made', 'Made'), num('hours', 'Hours')],
      rows: shown,
      totals: { number: 'Total', jobs: sum(shown, 'jobs'), done: sum(shown, 'done'), short: sum(shown, 'short') },
      notes: [`Job lists made from ${from} to ${to}${openOnly ? ', open ones only' : ''}. Hours run from when the list was made to when it finished or was cancelled, or to now while it is open.`],
      truncated: rows.length > LIMIT,
    };
  }

  private async lotTrace(companyId: string, params: BinReportParams): Promise<Built> {
    const code = (params.lotCode ?? '').trim();
    if (code === '') throw new StockError('Enter the batch number to trace.', 'BAD_INPUT');
    const lots = await this.q<{ id: string; product_id: string; name: string; code: string; expires_on: string | null; state: string }>(sql`
      SELECT lt.id, lt.product_id, p.name, lt.code, lt.expires_on::text AS expires_on, lt.state FROM stock_lots lt JOIN products p ON p.id = lt.product_id
       WHERE lt.company_id = ${companyId}::uuid AND lower(lt.code) = lower(${code}) ${params.productId === undefined || params.productId === '' ? sql`` : sql`AND lt.product_id = ${params.productId}`} ORDER BY p.name LIMIT 20`);
    if (lots.length === 0) throw new StockError(`No batch ${code} could be found.`, 'NOT_FOUND');
    const events = await this.q<{ at: string; product: string; kind: string; bin: string; qty: number; doc_type: string | null; doc_id: string | null; party: string | null; order_number: string | null; unit: string | null }>(sql`
      SELECT bm.occurred_at::text AS at, p.name AS product, bm.kind, b.full_code AS bin, bm.quantity::float8 AS qty, bm.document_type AS doc_type, bm.document_id AS doc_id,
             o.customer_name AS party, o.order_number, um.code AS unit
        FROM stock_bin_movements bm JOIN stock_bins b ON b.id = bm.bin_id JOIN products p ON p.id = bm.product_id LEFT JOIN units_of_measure um ON um.id = p.base_unit_id
        LEFT JOIN orders o ON bm.document_type = 'order' AND o.id = bm.document_id
       WHERE bm.company_id = ${companyId}::uuid AND bm.lot_id IN (${sql.join(lots.map((l) => sql`${l.id}::uuid`), sql`, `)})
       ORDER BY bm.id LIMIT ${LIMIT}`);
    const now = await this.q<{ bin: string; q: number }>(sql`
      SELECT b.full_code AS bin, sum(sb.on_hand)::float8 AS q FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id
       WHERE sb.lot_id IN (${sql.join(lots.map((l) => sql`${l.id}::uuid`), sql`, `)}) AND sb.on_hand > 0 GROUP BY 1 ORDER BY 1`);
    const kindWords: Record<string, string> = { receipt: 'Received', issue: 'Left', move_out: 'Moved out of', move_in: 'Moved into', count_variance: 'Count difference', adjust: 'Adjusted', opening: 'Opening stock', status_change: 'Status change', wind_down: 'Bins switched off' };
    const shown = events.map((e) => ({
      when: e.at.slice(0, 16).replace('T', ' '),
      what: kindWords[e.kind] ?? e.kind,
      bin: e.bin === 'UNASSIGNED' ? 'Unassigned' : e.bin,
      quantity: e.qty,
      unit: e.unit,
      document: documentWords(e),
      customer: e.party,
    }));
    const held = now.reduce((n, r) => n + r.q, 0);
    const received = events.filter((e) => e.kind === 'receipt' || e.kind === 'opening').reduce((n, e) => n + e.qty, 0);
    const left = events.filter((e) => e.kind === 'issue').reduce((n, e) => n - e.qty, 0);
    return {
      columns: [text('when', 'When'), text('what', 'What happened'), text('bin', 'Bin'), num('quantity', 'Quantity'), text('unit', 'Unit'), text('document', 'Document'), text('customer', 'Customer')],
      rows: shown,
      totals: { when: 'Received', what: String(Math.round(received * 1000) / 1000), bin: 'Left', quantity: Math.round(left * 1000) / 1000, document: 'Held now', customer: String(Math.round(held * 1000) / 1000) },
      notes: [
        ...lots.map((l) => `${l.name}, batch ${l.code}${l.expires_on === null ? '' : `, expires ${l.expires_on}`}, ${l.state === 'ok' ? 'good' : l.state}.`),
        now.length === 0 ? 'None of it is held in a bin now.' : `Held now: ${now.map((r) => `${r.bin === 'UNASSIGNED' ? 'Unassigned' : r.bin} ${String(r.q)}`).join(', ')}.`,
      ],
      truncated: events.length >= LIMIT,
    };
  }

  private async putawayOverrides(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const rows = await this.q<{ at: string; who: string | null; product: string; suggested: string | null; actual: string; reason: string | null }>(sql`
      SELECT t.done_at::text AS at, coalesce(u.name, t.done_by) AS who, p.name AS product, sb.full_code AS suggested, db.full_code AS actual, t.override_reason AS reason
        FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id JOIN products p ON p.id = t.product_id
        JOIN stock_bins db ON db.id = t.done_to_bin_id LEFT JOIN stock_bins sb ON sb.id = t.to_bin_id LEFT JOIN users u ON u.id::text = t.done_by
       WHERE t.company_id = ${companyId}::uuid AND l.kind = 'put_away' AND t.state IN ('done','short') AND t.done_to_bin_id IS NOT NULL AND t.to_bin_id IS DISTINCT FROM t.done_to_bin_id
         AND t.done_at >= ${from}::date AND t.done_at < ${to}::date + 1 ${where}
       ORDER BY t.done_at DESC LIMIT ${LIMIT}`);
    const words: Record<string, string> = { bin_full: 'The bin is full', bin_blocked: 'The bin is blocked', closer: 'Another bin is closer', wrong_class: 'Does not suit the bin', other: 'Other' };
    const shown = rows.map((r) => ({ when: r.at.slice(0, 16).replace('T', ' '), person: r.who ?? 'Unknown', product: r.product, suggested: r.suggested ?? 'No place was found', put_in: r.actual, because: r.reason === null ? 'No bin was suggested' : (words[r.reason] ?? r.reason) }));
    return {
      columns: [text('when', 'When'), text('person', 'Person'), text('product', 'Product'), text('suggested', 'Suggested'), text('put_in', 'Put in'), text('because', 'Because')],
      rows: shown,
      totals: null,
      notes: [`Goods put in a bin other than the one suggested, from ${from} to ${to}. Where the same reason keeps coming up, change the put-away rule.`],
      truncated: false,
    };
  }

  private async binLedger(companyId: string, params: BinReportParams, where: ReturnType<typeof sql>): Promise<Built> {
    const { from, to } = this.period(params);
    const cap = params.exportAll === true ? 50_000 : LIMIT;
    const rows = await this.q<{ id: string; at: string; location: string; bin: string; product: string; sku: string; batch: string | null; kind: string; qty: number; unit: string | null; doc_type: string | null; doc_id: string | null; reason: string | null; who: string | null; note: string }>(sql`
      SELECT bm.id::text, bm.occurred_at::text AS at, l.code AS location, b.full_code AS bin, p.name AS product, p.sku, lt.code AS batch, bm.kind, bm.quantity::float8 AS qty, um.code AS unit,
             bm.document_type AS doc_type, bm.document_id AS doc_id, bm.reason_code AS reason, coalesce(u.name, bm.actor_id) AS who, bm.note
        FROM stock_bin_movements bm JOIN stock_bins b ON b.id = bm.bin_id JOIN stock_locations l ON l.id = bm.location_id JOIN products p ON p.id = bm.product_id LEFT JOIN units_of_measure um ON um.id = p.base_unit_id
        LEFT JOIN stock_lots lt ON lt.id = bm.lot_id LEFT JOIN users u ON u.id::text = bm.actor_id
       WHERE bm.company_id = ${companyId}::uuid AND bm.occurred_at >= ${from}::date AND bm.occurred_at < ${to}::date + 1 ${where}
       ORDER BY bm.id LIMIT ${cap + 1}`);
    const shown = rows.slice(0, cap).map((r) => ({ number: r.id, when: r.at.slice(0, 19).replace('T', ' '), location: r.location, bin: r.bin, product: r.product, sku: r.sku, batch: r.batch, kind: r.kind, quantity: r.qty, unit: r.unit, document: r.doc_type === null ? null : `${r.doc_type} ${r.doc_id ?? ''}`.trim(), reason: r.reason, person: r.who, note: r.note }));
    return {
      columns: [text('number', 'Entry'), text('when', 'When'), text('location', 'Location'), text('bin', 'Bin'), text('product', 'Product'), text('sku', 'SKU'), text('batch', 'Batch'), text('kind', 'Kind'), num('quantity', 'Quantity'), text('unit', 'Unit'), text('document', 'Document'), text('reason', 'Reason'), text('person', 'Person'), text('note', 'Note')],
      rows: shown,
      totals: { number: 'Net', quantity: sum(shown, 'quantity') },
      notes: [`Every change of what is in a bin from ${from} to ${to}, oldest first. A move shows as two lines that cancel each other out.`],
      truncated: rows.length > cap,
    };
  }
}
