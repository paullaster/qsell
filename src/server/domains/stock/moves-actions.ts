'use server';

import { drizzleDb } from '@/server/db/drizzle/client';
import { runStock, objectOf } from './action-support';
import { listStockMoves } from './moves';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** A page of stock moves, newest first. A movement is a record and is never changed here. */
export async function stockMovesAction(input: unknown) {
  return await runStock('inventory:read', async (ctx) => {
    const i = objectOf(input);
    return await listStockMoves(
      drizzleDb,
      ctx.companyId,
      { query: str(i.query, 100), kind: str(i.kind, 60), from: str(i.from, 10), to: str(i.to, 10) },
      typeof i.cursor === 'string' ? i.cursor.slice(0, 400) : null,
    );
  });
}
