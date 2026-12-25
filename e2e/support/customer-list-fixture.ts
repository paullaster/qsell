/**
 * Four customers with a tag of the test's own, so the list can be searched down to exactly them: one over their credit limit, one cash
 * customer, one to be blocked and unblocked, one inactive.
 *   tsx e2e/support/customer-list-fixture.ts <tag>     prints one JSON line
 */
import { execFileSync } from 'node:child_process';
import { e2eEnvironment } from './env';

export interface ListFixture {
  tag: string;
  over: { number: string; name: string };
  cash: { number: string; name: string };
  target: { number: string; name: string };
  inactive: { number: string; name: string };
  /** Has paid 300.00 more than they owe, as an unapplied receipt on the ledger. */
  paid: { number: string; name: string };
}

async function main(): Promise<void> {
  const tag = process.argv[2] ?? 'x';
  const { getContainer } = await import('@/server/di/container');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const company = await getContainer().companySettings.ensureSeeded();
  const make = async (kind: string, values: Record<string, unknown>) => {
    const number = `LST-${tag}-${kind}`;
    const name = `List ${tag} ${kind}`;
    const [row] = await db.insert(schema.customers).values({ companyId: company.id, number, name, phone: '0700000000', ...values } as never).returning();
    return { number, name, id: row?.id ?? '' };
  };
  const over = await make('Over', { accountType: 'credit', creditLimit: '1000', balance: '5000' });
  const paid = await make('Paid', { accountType: 'credit', creditLimit: '1000' });
  const post = (customerId: string, documentType: 'invoice' | 'payment', amountCents: number) =>
    getContainer().finance.customerLedger.addEntry(db, { companyId: company.id, customerId, documentType, documentNo: `${documentType}-${tag}`, amountCents, currency: 'KES', postingDate: '2026-11-01' });
  await post(over.id, 'invoice', 500000);
  await post(paid.id, 'payment', -30000);
  const strip = ({ number, name }: { number: string; name: string }) => ({ number, name });
  const fixture: ListFixture = {
    tag,
    over: { number: over.number, name: over.name },
    paid: { number: paid.number, name: paid.name },
    cash: strip(await make('Cash', { accountType: 'cash' })),
    target: strip(await make('Target', { accountType: 'credit', creditLimit: '20000' })),
    inactive: strip(await make('Inactive', { accountType: 'cash', isActive: false })),
  };
  process.stdout.write(`FIXTURE ${JSON.stringify(fixture)}\n`);
}

/** Makes the customers from a test and returns who they are. */
export function listCustomers(tag: string): ListFixture {
  const output = execFileSync('pnpm', ['exec', 'tsx', 'e2e/support/customer-list-fixture.ts', tag], { env: { ...process.env, ...e2eEnvironment() }, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const line = output.split('\n').find((l) => l.startsWith('FIXTURE '));
  if (line === undefined) throw new Error(`the customer list fixture printed nothing usable: ${output.slice(-500)}`);
  return JSON.parse(line.slice('FIXTURE '.length)) as ListFixture;
}

if (process.argv[1]?.endsWith('customer-list-fixture.ts') === true) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
