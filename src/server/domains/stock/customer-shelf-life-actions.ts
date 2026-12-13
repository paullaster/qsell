'use server';

import { and, eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { customers } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { checkShelfLife, type ShelfLifeAsk } from '@/lib/customer-shelf-life';
import { idOf, objectOf, runStock } from './action-support';
import { StockError } from './errors';

/** The shortest shelf life this customer accepts, for their card. */
export async function customerShelfLifeAction(customerId: unknown) {
  return await runStock('customers:read', async (ctx): Promise<ShelfLifeAsk> => {
    const [row] = await drizzleDb
      .select({ percent: customers.minShelfLifePercent, days: customers.minShelfLifeDays })
      .from(customers)
      .where(and(eq(customers.id, idOf(customerId, 'customer')), eq(customers.companyId, ctx.companyId)))
      .limit(1);
    if (row === undefined) throw new StockError('That customer could not be found.', 'NOT_FOUND');
    return { percent: row.percent, days: row.days };
  });
}

/** Sets it, or clears it with both left empty. Recorded with who and when. */
export async function saveCustomerShelfLifeAction(customerId: unknown, input: unknown) {
  return await runStock(
    'customers:update',
    async (ctx): Promise<ShelfLifeAsk> => {
      const id = idOf(customerId, 'customer');
      const checked = checkShelfLife(objectOf(input));
      if (!checked.ok) throw new StockError(checked.error, 'BAD_INPUT');
      const done = await drizzleDb
        .update(customers)
        .set({ minShelfLifePercent: checked.value.percent, minShelfLifeDays: checked.value.days, updatedAt: new Date() })
        .where(and(eq(customers.id, id), eq(customers.companyId, ctx.companyId)))
        .returning({ id: customers.id });
      if (done.length === 0) throw new StockError('That customer could not be found.', 'NOT_FOUND');
      await getContainer().decisionLog.record({
        companyId: ctx.companyId,
        subject: { type: 'customer', id },
        action: 'customer.min_shelf_life_set',
        actor: { type: 'user', id: ctx.userId },
        inputs: { percent: checked.value.percent, days: checked.value.days },
      });
      return checked.value;
    },
    ['/admin/customers'],
  );
}
