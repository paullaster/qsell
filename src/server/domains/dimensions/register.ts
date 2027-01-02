import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { dimensions, dimensionValues, type DimensionRow, type DimensionValueRow } from '@/server/db/drizzle/schema';
import { escapeLike } from '@/server/domains/lookups/request';
import { keysetOf, pageFrom, REGISTER_EXPORT_MAX, type RegisterSort } from '@/server/domains/settings/register';
import { PAGE_SIZE } from '@/server/domains/settings/paging';
import type { RegisterFilter } from '@/lib/list-register';

const newestOf = (t: { createdAt: AnyPgColumn }): RegisterSort => ({ expr: sql`${t.createdAt}`, dir: 'desc', cast: 'timestamptz' });
const sortsOf = (t: { createdAt: AnyPgColumn; code: AnyPgColumn; name: AnyPgColumn }): Record<string, RegisterSort> => ({
  newest: newestOf(t),
  oldest: { expr: sql`${t.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  code: { expr: sql`lower(${t.code})`, dir: 'asc', cast: 'text' },
  name: { expr: sql`lower(${t.name})`, dir: 'asc', cast: 'text' },
});
const DIMENSION_SORTS = sortsOf(dimensions);
const VALUE_SORTS = sortsOf(dimensionValues);

function dimensionConditions(companyId: string, f: RegisterFilter): SQL[] {
  const c: SQL[] = [eq(dimensions.companyId, companyId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${dimensions.code} ILIKE ${like} OR ${dimensions.name} ILIKE ${like})`);
  }
  if (f.state !== '') c.push(eq(dimensions.isActive, f.state === 'on'));
  if (f.kind === 'default') c.push(eq(dimensions.isDefault, true));
  if (f.kind === 'global') c.push(eq(dimensions.isGlobal, true));
  if (f.kind === 'shortcut') c.push(eq(dimensions.isShortcut, true));
  if (f.kind === 'child') c.push(sql`${dimensions.parentId} IS NOT NULL`);
  return c;
}

function valueConditions(dimensionId: string, f: RegisterFilter): SQL[] {
  const c: SQL[] = [eq(dimensionValues.dimensionId, dimensionId)];
  if (f.query !== '') {
    const like = `%${escapeLike(f.query)}%`;
    c.push(sql`(${dimensionValues.code} ILIKE ${like} OR ${dimensionValues.name} ILIKE ${like})`);
  }
  if (f.state !== '') c.push(eq(dimensionValues.isActive, f.state === 'on'));
  if (f.kind === 'blocked') c.push(eq(dimensionValues.blocked, true));
  if (f.kind === 'child') c.push(sql`${dimensionValues.parentId} IS NOT NULL`);
  return c;
}

async function dimensionRows(db: DrizzleDb, companyId: string, f: RegisterFilter, limit: number, cursor: string | null) {
  const sort = DIMENSION_SORTS[f.sort] ?? newestOf(dimensions);
  const { where, order } = keysetOf(sort, sql`${dimensions.id}::text`, cursor);
  const found = await db
    .select({ d: dimensions, key: sql<string>`(${sort.expr})::text` })
    .from(dimensions)
    .where(and(...dimensionConditions(companyId, f), ...where))
    .orderBy(order)
    .limit(limit + 1);
  const page = pageFrom(found, limit, (x) => ({ k: x.key, id: x.d.id }));
  return { rows: page.rows.map((x): DimensionRow => x.d), nextCursor: page.nextCursor };
}

async function valueRows(db: DrizzleDb, dimensionId: string, f: RegisterFilter, limit: number, cursor: string | null) {
  const sort = VALUE_SORTS[f.sort] ?? newestOf(dimensionValues);
  const { where, order } = keysetOf(sort, sql`${dimensionValues.id}::text`, cursor);
  const found = await db
    .select({ v: dimensionValues, key: sql<string>`(${sort.expr})::text` })
    .from(dimensionValues)
    .where(and(...valueConditions(dimensionId, f), ...where))
    .orderBy(order)
    .limit(limit + 1);
  const page = pageFrom(found, limit, (x) => ({ k: x.key, id: x.v.id }));
  return { rows: page.rows.map((x): DimensionValueRow => x.v), nextCursor: page.nextCursor };
}

export const listDimensions = (db: DrizzleDb, companyId: string, f: RegisterFilter, cursor: string | null) => dimensionRows(db, companyId, f, PAGE_SIZE, cursor);
export const listValues = (db: DrizzleDb, dimensionId: string, f: RegisterFilter, cursor: string | null) => valueRows(db, dimensionId, f, PAGE_SIZE, cursor);

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportDimensions(db: DrizzleDb, companyId: string, f: RegisterFilter): Promise<DimensionRow[] | null> {
  const { rows, nextCursor } = await dimensionRows(db, companyId, f, REGISTER_EXPORT_MAX, null);
  return nextCursor === null ? rows : null;
}
export async function exportValues(db: DrizzleDb, dimensionId: string, f: RegisterFilter): Promise<DimensionValueRow[] | null> {
  const { rows, nextCursor } = await valueRows(db, dimensionId, f, REGISTER_EXPORT_MAX, null);
  return nextCursor === null ? rows : null;
}

export interface DimensionTotals {
  count: number;
  inUse: number;
  switchedOff: number;
  /** Dimensions offered on records as global or shortcut dimensions. */
  offered: number;
}
export interface ValueTotals {
  count: number;
  inUse: number;
  switchedOff: number;
  blocked: number;
}

/** Figures over everything the request matches, not only the page on screen. */
export async function dimensionTotals(db: DrizzleDb, companyId: string, f: RegisterFilter): Promise<DimensionTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      inUse: sql<number>`count(*) FILTER (WHERE ${dimensions.isActive})::int`,
      offered: sql<number>`count(*) FILTER (WHERE ${dimensions.isGlobal} OR ${dimensions.isShortcut})::int`,
    })
    .from(dimensions)
    .where(and(...dimensionConditions(companyId, f)));
  const count = row?.count ?? 0;
  const inUse = row?.inUse ?? 0;
  return { count, inUse, switchedOff: count - inUse, offered: row?.offered ?? 0 };
}

export async function valueTotals(db: DrizzleDb, dimensionId: string, f: RegisterFilter): Promise<ValueTotals> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      inUse: sql<number>`count(*) FILTER (WHERE ${dimensionValues.isActive})::int`,
      blocked: sql<number>`count(*) FILTER (WHERE ${dimensionValues.blocked})::int`,
    })
    .from(dimensionValues)
    .where(and(...valueConditions(dimensionId, f)));
  const count = row?.count ?? 0;
  const inUse = row?.inUse ?? 0;
  return { count, inUse, switchedOff: count - inUse, blocked: row?.blocked ?? 0 };
}
