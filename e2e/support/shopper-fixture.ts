/**
 * Makes a shopper (a verified storefront login with its customer card) for one test, with `orders` orders of their own and one
 * order that belongs to somebody else, and prints what the test needs as one line of JSON. Run with the end-to-end environment:
 *   tsx e2e/support/shopper-fixture.ts <tag> <orders>
 * A new tag makes a new shopper, so a retried test starts clean.
 */
import { testCustomerId } from '../../src/server/testing/order-customer';
import { sql } from 'drizzle-orm';
import { E2E_SHOPPER_PASSWORD } from './constants';

async function main(): Promise<void> {
  const [tag, count, ...flags] = process.argv.slice(2);
  const saved = flags.includes('saved') ? 'saved' : undefined;
  // `unpaid`: the shopper's first order is waiting for its payment (a prompt went out and nothing came back).
  const unpaid = flags.includes('unpaid');
  // `invoiced`: the shopper's shipped orders (the even ones) each carry a tax invoice, so goods can be sent back from them.
  const invoiced = flags.includes('invoiced');
  if (tag === undefined || count === undefined)
    throw new Error('usage: shopper-fixture <tag> <orders> [saved] [unpaid] [invoiced]');
  const { getContainer } = await import('@/server/di/container');
  const { UserRepository } = await import('@/server/domains/auth/user-repository');
  const { StorefrontCustomerService } =
    await import('@/server/domains/customers/storefront-service');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  const branch = await container.branches.getDefault(company.id);
  if (branch === null) throw new Error('e2e fixture: the company has no default branch');
  const email = `shopper-${tag}@example.test`;
  const name = `Shopper ${tag}`;
  const customer = await StorefrontCustomerService.ensure({ name, email, phone: '0711000111' });
  await new UserRepository().create({
    email,
    password: E2E_SHOPPER_PASSWORD,
    name,
    role: 'customer',
    customerStoreId: customer.id,
    emailVerified: true,
  });
  const card = await container.customers.ensureStorefrontCustomer(company.id, {
    name,
    email,
    phone: '0711000111',
  });
  // With `saved`, the shopper already has one address in their book, written and with no place on the map.
  if (saved === 'saved') {
    await container.customers.addAddress(card.id, { label: 'Home', recipientName: name, recipientPhone: '0711000111', street: `${tag} Saved Close`, city: 'Nairobi', countyOrState: 'Nairobi', country: 'Kenya', isDefault: true });
  }

  const numbers: string[] = [];
  const insert = async (n: number, userId: string, label: string): Promise<void> => {
    const id = `sh_${tag}_${String(n)}`;
    const number = `SH-${tag}-${String(n)}`;
    if (userId === customer.id) numbers.push(number);
    const created = new Date(Date.now() - n * 3_600_000).toISOString();
    await db.execute(sql`INSERT INTO orders (currency, id, order_number, user_id, branch_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, status, payment_status, internal_notes, created_at, trade_customer_id)
      VALUES ('KES', ${id}, ${number}, ${userId}, ${branch.id}::uuid, ${name}, ${email}, '0711000111', '{"street":"1 Moi Avenue","city":"Nairobi","countyOrState":"Nairobi","country":"Kenya"}'::jsonb, 1000, 160, 0, 1160, 'mpesa_daraja', ${n % 2 === 0 ? 'shipped' : 'pending'}, ${unpaid && n === 1 ? 'unpaid' : 'paid'}, ${`INTERNAL-${label}`}, ${created}::timestamptz, ${await testCustomerId(db)}::uuid)`);
    await db.execute(sql`INSERT INTO order_items (order_id, product_id, product_name, sku, quantity, unit_price, total_price, image_url)
      VALUES (${id}, 'p1', ${`Solar lamp ${tag}`}, 'SL-1', 2, 500, 1000, '')`);
    if (invoiced && n % 2 === 0 && userId === customer.id)
      await db.execute(sql`INSERT INTO invoice_documents (order_id, order_number, invoice_number, document_type, customer_email, customer_name, currency, subtotal, tax, shipping_fee, total_amount, pdf_storage_key, email_status, meta)
        VALUES (${id}, ${number}, ${`TI-${tag}-${String(n)}`}, 'tax_invoice', ${email}, ${name}, 'KES', 1000, 160, 0, 1160, 'x.pdf', 'not_sent', '{}'::jsonb)`);
  };
  for (let n = 1; n <= Number(count); n += 1) await insert(n, customer.id, 'mine');
  await insert(99, `someone-else-${tag}`, 'theirs');
  // The link in the shopper's own message for the waiting order, for the test of a shopper without an account.
  const trackToken = unpaid ? ((await container.trackingLinks.tokenFor(company.id, `sh_${tag}_1`)) ?? '') : '';
  process.stdout.write(
    `FIXTURE ${JSON.stringify({ email, password: E2E_SHOPPER_PASSWORD, numbers, otherNumber: `SH-${tag}-99`, otherId: `sh_${tag}_99`, trackToken, orderIds: Array.from({ length: Number(count) }, (_, i) => `sh_${tag}_${String(i + 1)}`) })}\n`,
  );
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
