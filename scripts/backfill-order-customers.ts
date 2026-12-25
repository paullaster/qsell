/**
 * Gives every order, and every quotation, that has no customer the customer it belongs to, by id (section 29 of the project rules).
 *
 *   npx tsx scripts/backfill-order-customers.ts            # dry run: says what it would do and changes nothing
 *   npx tsx scripts/backfill-order-customers.ts --apply    # does it, then checks the database rules once nothing is left without one
 *
 * An order or quotation is matched to the customer behind its sign-in, then to the card with its email, then (with no email) the card with its phone.
 * Otherwise one cash customer is made for that person from the details on the order, and an order with no details goes to the walk-in
 * customer. These orders were never on account, so they are marked as cash orders. A quotation keeps its own name, email and phone, and
 * a proforma invoice is left alone (it may have no customer until it is converted). Nothing is posted to any customer's account.
 * Safe to run again: it only looks at orders that still have no customer.
 */
/* eslint-disable no-console -- a CLI: printing the result is its whole job */
import 'dotenv/config';
import { sql } from 'drizzle-orm';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const { getContainer } = await import('@/server/di/container');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const { backfillOrderCustomers, backfillQuoteCustomers } =
    await import('@/server/domains/customers/order-customer-backfill');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();

  const deps = {
    db,
    customers: container.customers,
    walkIn: (id: string) => container.cashSales.walkIn(id),
    defaultCompanyId: company.id,
  };
  console.log(
    apply ? 'Applied.' : 'Dry run: nothing was changed. Run again with --apply to do it.',
  );
  const reports = [
    {
      label: 'orders',
      rule: 'orders_customer_chk',
      table: 'orders',
      report: await backfillOrderCustomers(deps, { apply }),
    },
    {
      label: 'quotations',
      rule: 'sales_quotes_customer_chk',
      table: 'sales_quotes',
      report: await backfillQuoteCustomers(deps, { apply }),
    },
  ];

  for (const { label, rule, table, report } of reports) {
    console.log(`\n${label}: ${report.found} with no customer`);
    console.log(`  found by sign-in: ${report.by.sign_in}`);
    console.log(`  found by email: ${report.by.email}`);
    console.log(`  found by phone: ${report.by.phone}`);
    console.log(
      `  given a new customer card: ${report.by.new_card} (${report.cardsMade} cards ${apply ? 'made' : 'to make'})`,
    );
    console.log(`  given to the walk-in customer: ${report.by.walk_in}`);
    if (apply) console.log(`  updated: ${report.updated}`);
    for (const failure of report.failed)
      console.log(`  could not do ${failure.orderId}: ${failure.reason}`);
    if (apply) console.log(`  still with no customer: ${report.remaining}`);
    if (apply && report.remaining === 0) {
      await db.execute(sql.raw(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${rule}`));
      console.log(
        `  the database rule that every ${label === 'orders' ? 'order' : 'quotation'} has a customer is now checked on every row.`,
      );
    }
  }
  const failed = reports.some(({ report }) => report.failed.length > 0);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
