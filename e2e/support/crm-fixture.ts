/**
 * One customer with a tag of the test's own, for the CRM contact screens.
 *   tsx e2e/support/crm-fixture.ts <tag>     prints one JSON line
 */
import { execFileSync } from 'node:child_process';
import { e2eEnvironment } from './env';

export interface CrmFixture {
  name: string;
}

async function main(): Promise<void> {
  const tag = process.argv[2] ?? 'x';
  const { getContainer } = await import('@/server/di/container');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const company = await getContainer().companySettings.ensureSeeded();
  const name = `Crm shop ${tag}`;
  await db.insert(schema.customers).values({ companyId: company.id, number: `CRM-${tag}`, name, accountType: 'cash' } as never);
  process.stdout.write(`FIXTURE ${JSON.stringify({ name })}\n`);
}

export function crmCustomer(tag: string): CrmFixture {
  const output = execFileSync('pnpm', ['exec', 'tsx', 'e2e/support/crm-fixture.ts', tag], { env: { ...process.env, ...e2eEnvironment() }, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const line = output.split('\n').find((l) => l.startsWith('FIXTURE '));
  if (line === undefined) throw new Error(`the CRM fixture printed nothing usable: ${output.slice(-500)}`);
  return JSON.parse(line.slice('FIXTURE '.length)) as CrmFixture;
}

if (process.argv[1]?.endsWith('crm-fixture.ts') === true) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
