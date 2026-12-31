import { sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';

type Tx = Pick<DrizzleDb, 'execute'>;

/** Every way a unit of measure may be written (code, name, symbol, any case) mapped to its code, so what is saved is always a unit that exists. */
export async function unitCodes(tx: Tx): Promise<Map<string, string>> {
  const known = await tx.execute<{ code: string; name: string; symbol: string | null }>(sql`SELECT code, name, symbol FROM units_of_measure WHERE is_active`);
  const map = new Map<string, string>();
  for (const u of known) for (const w of [u.code, u.name, u.symbol]) if (typeof w === 'string' && w !== '') map.set(w.toLowerCase(), u.code);
  return map;
}

/** The units each stock item can be counted in (its own and its alternates), and which of the ids exist. */
export async function itemUnits(tx: Tx, productIds: readonly string[]): Promise<{ known: Set<string>; units: Map<string, Set<string>> }> {
  const units = new Map<string, Set<string>>();
  if (productIds.length === 0) return { known: new Set(), units };
  const list = sql.join(productIds.map((p) => sql`${p}`), sql`, `);
  const own = await tx.execute<{ id: string; code: string }>(sql`SELECT p.id, u.code FROM products p JOIN units_of_measure u ON u.id = p.base_unit_id WHERE p.id IN (${list})`);
  const more = await tx.execute<{ id: string; code: string }>(sql`SELECT pu.product_id AS id, u.code FROM product_units pu JOIN units_of_measure u ON u.id = pu.unit_id WHERE pu.product_id IN (${list})`);
  for (const r of [...own, ...more]) (units.get(r.id) ?? units.set(r.id, new Set()).get(r.id))?.add(r.code.toLowerCase());
  return { known: new Set(own.map((r) => r.id)), units };
}
