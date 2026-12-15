/**
 * A 16% tax that is added to a price, for the quotes the fixtures write: a quote line takes its tax from one of the company's own rules
 * and never from a typed rate. Made once and found again after that.
 */
export async function vatForQuotes(): Promise<string> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const { taxCategories } = await import('@/server/db/drizzle/schema');
  const { eq } = await import('drizzle-orm');
  const id = 'e2e-vat-16';
  const [found] = await db.select({ id: taxCategories.id }).from(taxCategories).where(eq(taxCategories.id, id));
  if (found === undefined) await db.insert(taxCategories).values({ id, name: 'VAT', code: 'E2EVAT16', rate: '16', type: 'vat' });
  return id;
}
