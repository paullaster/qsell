import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * A place and everything under it, by its path. Paths are compared byte by byte (collation "C") so the range "from `path/` up to
 * `path0`" holds exactly the places below it whatever collation the database was made with; in a language collation "/" sorts as
 * if it were not there and the range finds nothing. The index `stock_bins_path_c_idx` is made in the same collation.
 */
export function underPath(column: AnyColumn | SQL, path: string): SQL {
  return sql`(${column} = ${path} OR (${column} COLLATE "C" >= ${`${path}/`} AND ${column} COLLATE "C" < ${`${path}0`}))`;
}
