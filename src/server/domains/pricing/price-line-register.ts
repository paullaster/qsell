import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import type { PriceLineFilter, PriceLineSort } from '@/lib/price-line-register';

const PAGE = 25;
export const PRICE_LINE_EXPORT_MAX = 50_000;

export interface PriceLineRow {
  /** The line's own id, with its kind, so a piece price and a carton price never share a key. */
  key: string;
  kind: 'own' | 'unit';
  productId: string;
  name: string;
  sku: string;
  /** Empty for the item's own unit. */
  unitId: string;
  unitCode: string;
  /** How many of the item's own unit one of this holds; null for the item's own unit. */
  perBase: number | null;
  /** The item's standard price for that unit. */
  standard: number | null;
  price: number;
  tiers: { fromQty: number; price: number }[];
  floorPrice: number | null;
  lockedUntil: string | null;
  validFrom: string;
}

export interface PriceLineTotals {
  count: number;
  own: number;
  other: number;
  below: number;
  withBreaks: number;
  fixed: number;
}

/** Every open price of the list, for the item's own unit and for each carton or pack, as one set of rows with the same columns. */
function lines(listId: string): SQL {
  return sql`
    SELECT 'own'::text AS kind, line.id::text AS id, line.product_id, p.name, p.sku, ''::text AS unit_id, coalesce(bu.code, '') AS unit_code, NULL::numeric AS per_base,
           coalesce(p.standard_price, p.price) AS standard, line.price, line.tiers, line.floor_price, line.locked_until, line.valid_from
      FROM price_list_lines line
      JOIN products p ON p.id = line.product_id
      LEFT JOIN units_of_measure bu ON bu.id = p.base_unit_id
     WHERE line.price_list_id = ${listId}::uuid AND line.valid_to IS NULL
    UNION ALL
    SELECT 'unit'::text, ul.id::text, ul.product_id, p.name, p.sku, ul.unit_id::text, u.code, pu.qty_per_base,
           coalesce(pu.price, coalesce(p.standard_price, p.price) * pu.qty_per_base), ul.price, ul.tiers, ul.floor_price, NULL::timestamptz, ul.valid_from
      FROM price_list_unit_lines ul
      JOIN products p ON p.id = ul.product_id
      JOIN units_of_measure u ON u.id = ul.unit_id
      LEFT JOIN product_units pu ON pu.product_id = ul.product_id AND pu.unit_id = ul.unit_id
     WHERE ul.price_list_id = ${listId}::uuid AND ul.valid_to IS NULL`;
}

const SORTS: Record<PriceLineSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  name: { expr: sql`x.name`, dir: 'asc', cast: 'text' },
  cheapest: { expr: sql`x.price`, dir: 'asc', cast: 'numeric' },
  dearest: { expr: sql`x.price`, dir: 'desc', cast: 'numeric' },
  below: { expr: sql`coalesce((x.price - x.standard) / nullif(x.standard, 0), 1000000)`, dir: 'asc', cast: 'numeric' },
  newest: { expr: sql`x.valid_from`, dir: 'desc', cast: 'timestamptz' },
};

function where(f: PriceLineFilter): SQL[] {
  const c: SQL[] = [];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(x.name ILIKE ${like} OR x.sku ILIKE ${like} OR x.unit_code ILIKE ${like})`);
  }
  if (f.unit === 'own') c.push(sql`x.kind = 'own'`);
  if (f.unit === 'other') c.push(sql`x.kind = 'unit'`);
  if (f.breaksOnly) c.push(sql`jsonb_array_length(coalesce(x.tiers, '[]'::jsonb)) > 0`);
  if (f.floorOnly) c.push(sql`x.floor_price IS NOT NULL`);
  if (f.belowOnly) c.push(sql`x.standard IS NOT NULL AND x.price < x.standard`);
  if (f.fixedOnly) c.push(sql`x.locked_until IS NOT NULL AND x.locked_until > now()`);
  return c;
}

const clause = (parts: SQL[]): SQL => (parts.length === 0 ? sql`true` : sql.join(parts, sql` AND `));

interface Raw extends Record<string, unknown> {
  kind: string;
  id: string;
  product_id: string;
  name: string;
  sku: string;
  unit_id: string;
  unit_code: string;
  per_base: string | null;
  standard: string | null;
  price: string;
  tiers: { fromQty: number | string; price: number | string }[] | null;
  floor_price: string | null;
  locked_until: Date | string | null;
  valid_from: Date | string;
  key: string;
  tie: string;
}

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

function rowOf(r: Raw): PriceLineRow {
  return {
    key: `${r.kind}:${r.id}`,
    kind: r.kind === 'unit' ? 'unit' : 'own',
    productId: r.product_id,
    name: r.name,
    sku: r.sku,
    unitId: r.unit_id,
    unitCode: r.unit_code,
    perBase: r.per_base === null ? null : Number(r.per_base),
    standard: r.standard === null ? null : Number(r.standard),
    price: Number(r.price),
    tiers: (r.tiers ?? []).map((t) => ({ fromQty: Number(t.fromQty), price: Number(t.price) })),
    floorPrice: r.floor_price === null ? null : Number(r.floor_price),
    lockedUntil: r.locked_until === null ? null : iso(r.locked_until),
    validFrom: iso(r.valid_from),
  };
}

async function rowsOf(db: DrizzleDb, listId: string, f: PriceLineFilter, limit: number, after: { k: string; id: string } | null) {
  const s = SORTS[f.sort];
  // A piece price and a carton price can share an item and a name, so the tie is broken by kind and id together.
  const tie = sql`(x.kind || ':' || x.id)`;
  const keyset = after === null ? [] : [sql`(${s.expr}, ${tie}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id})`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${tie} DESC` : sql`${s.expr} ASC, ${tie} ASC`;
  const found = [...(await db.execute<Raw>(sql`
    SELECT x.*, (${s.expr})::text AS key, (x.kind || ':' || x.id) AS tie FROM (${lines(listId)}) x
     WHERE ${clause([...where(f), ...keyset])}
     ORDER BY ${order}
     LIMIT ${limit + 1}`))];
  const page = found.slice(0, limit);
  const last = page.at(-1);
  return { rows: page.map(rowOf), next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.tie }) : null };
}

export async function listPriceLines(db: DrizzleDb, listId: string, f: PriceLineFilter, cursor: string | null) {
  return await rowsOf(db, listId, f, PAGE, cursor === null ? null : decodeCursor(cursor));
}

/** Everything the request matches, for a file; null when it is more than a file may hold. */
export async function exportPriceLines(db: DrizzleDb, listId: string, f: PriceLineFilter): Promise<PriceLineRow[] | null> {
  const { rows, next } = await rowsOf(db, listId, f, PRICE_LINE_EXPORT_MAX, null);
  return next === null ? rows : null;
}

/** The figures over everything the request matches, not only the page on screen. */
export async function priceLineTotals(db: DrizzleDb, listId: string, f: PriceLineFilter): Promise<PriceLineTotals> {
  const [row] = [...(await db.execute<{ count: number; own: number; other: number; below: number; with_breaks: number; fixed: number }>(sql`
    SELECT count(*)::int AS count,
           (count(*) FILTER (WHERE x.kind = 'own'))::int AS own,
           (count(*) FILTER (WHERE x.kind = 'unit'))::int AS other,
           (count(*) FILTER (WHERE x.standard IS NOT NULL AND x.price < x.standard))::int AS below,
           (count(*) FILTER (WHERE jsonb_array_length(coalesce(x.tiers, '[]'::jsonb)) > 0))::int AS with_breaks,
           (count(*) FILTER (WHERE x.locked_until IS NOT NULL AND x.locked_until > now()))::int AS fixed
      FROM (${lines(listId)}) x WHERE ${clause(where(f))}`))];
  return { count: row?.count ?? 0, own: row?.own ?? 0, other: row?.other ?? 0, below: row?.below ?? 0, withBreaks: row?.with_breaks ?? 0, fixed: row?.fixed ?? 0 };
}
