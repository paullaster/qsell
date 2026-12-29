import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AppContainer } from '@/server/di/container';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import { testCustomerId } from '@/server/testing/order-customer';

/**
 * An order always names its customer, by id, and the database holds that line.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === '')('every order has a customer (database)', () => {
  let c: AppContainer;
  let db: typeof Db;
  let companyId = '';
  const tag = randomUUID().slice(0, 8);

  const place = (id: string, customerId: string | null) =>
    db.execute(sql`INSERT INTO orders (currency, id, order_number, user_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, trade_customer_id)
      VALUES ('KES', ${id}, ${`OC-${id}`}, 'u', 'n', 'e@x.io', '1', '{"street":"s","city":"c","countyOrState":"x","country":"k"}'::jsonb, 1, 0, 0, 1, 'cash', ${customerId}::uuid)`);

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
  });

  it('refuses an order with no customer id', async () => {
    await expect(place(`oc_none_${tag}`, null)).rejects.toThrow();
    const rows = await db.execute(sql`SELECT 1 FROM orders WHERE id = ${`oc_none_${tag}`}`);
    expect(rows.length).toBe(0);
  });

  it('refuses an order whose customer id is not a card', async () => {
    await expect(place(`oc_ghost_${tag}`, randomUUID())).rejects.toThrow();
  });

  it('takes an order with a customer id, and that customer then cannot be deleted', async () => {
    const customerId = await testCustomerId(db);
    await place(`oc_ok_${tag}`, customerId);
    await expect(c.customers.deleteCustomer(companyId, customerId)).rejects.toThrow(/has orders and cannot be deleted/);
    const rows = await db.execute(sql`SELECT trade_customer_id FROM orders WHERE id = ${`oc_ok_${tag}`}`);
    expect(rows[0]?.trade_customer_id).toBe(customerId);
  });

  it('does not match two guests on a placeholder phone', async () => {
    await c.customers.saveCustomer(companyId, {
      name: `Placeholder ${tag}`, email: '', phone: '—', street: '', city: '', countyOrState: '', postalCode: '', country: 'Kenya',
      accountType: 'cash', creditLimit: 0, paymentTermDays: 0, transmitInvoicesToKra: true, buyerKraPin: null,
      dimensionCodes: { global: {}, shortcut: {} }, blocked: 'none',
    } as never);
    expect(await c.customers.lookupGuestByPhone(companyId, '—')).toBeNull();
  });
});
