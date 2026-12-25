import { randomUUID } from 'node:crypto';

interface Db {
  insert: (table: never) => {
    values: (row: never) => { returning: () => Promise<{ id: string }[]> };
  };
}

/**
 * A customer card for a test order. Every order names its customer by id (the database refuses one that does not), so a test that writes
 * an order directly makes the card first and puts this id in `trade_customer_id`. Each call makes a new card, so tests share nothing.
 */
const known = new Map<string, string>();

/**
 * Pass `{ key }` to get the same card every time for the same key (the same person on two orders), or `{ walkIn: true }` for the
 * company's walk-in card, which stands for a buyer who gave no details.
 */
export async function testCustomerId(
  db: unknown,
  who: { key?: string; name?: string; walkIn?: boolean } = {},
): Promise<string> {
  const { getContainer } = await import('@/server/di/container');
  const schema = await import('@/server/db/drizzle/schema');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  if (who.walkIn === true) return await container.cashSales.walkIn(company.id);
  const kept = who.key === undefined ? undefined : known.get(who.key);
  if (kept !== undefined) return kept;
  const tag = randomUUID().slice(0, 12);
  const [card] = await (db as Db)
    .insert(schema.customers as never)
    .values({
      companyId: company.id,
      number: `TC-${tag}`,
      name: who.name ?? `Test customer ${tag}`,
      accountType: 'cash',
    } as never)
    .returning();
  if (who.key !== undefined) known.set(who.key, card.id);
  return card.id;
}
