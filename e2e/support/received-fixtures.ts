/**
 * Set-up for the till M-Pesa end-to-end tests that a person could not do from the screens (Safaricom telling the shop about a payment),
 * printed as one line of JSON. Run with the end-to-end environment:
 *   tsx e2e/support/received-fixtures.ts pay <amount> <payer name>   a payment made to the test shop's M-Pesa paybill, confirmed by Safaricom
 *   tsx e2e/support/received-fixtures.ts state <code>                where that payment stands (and what counted it)
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { e2eEnvironment } from './env';

async function pay(amount: string, name: string): Promise<Record<string, string>> {
  const { getContainer } = await import('@/server/di/container');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const { paymentMethods, providerTransactions } = await import('@/server/db/drizzle/schema');
  const companyId = (await getContainer().companySettings.ensureSeeded()).id;
  const [method] = await db.select().from(paymentMethods).where(eq(paymentMethods.code, 'E2EMPESAM')).limit(1);
  if (method === undefined) throw new Error('e2e fixture: the M-Pesa paybill method is not seeded');
  const code = `E${randomUUID().replace(/-/g, '').slice(0, 9).toUpperCase()}`;
  await db.insert(providerTransactions).values({ currency: 'KES', companyId, providerId: method.providerId, methodId: method.id, kind: 'c2b', platformReference: code, amount: Number(amount).toFixed(4), shortcode: method.channelNumber, state: 'verified', payerName: name, occurredAt: new Date(), verifiedBy: 'e2e' });
  return { code };
}

async function state(code: string): Promise<Record<string, string>> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const { providerTransactions } = await import('@/server/db/drizzle/schema');
  const [row] = await db.select().from(providerTransactions).where(eq(providerTransactions.platformReference, code)).limit(1);
  return { state: row?.state ?? 'missing', consumedType: row?.consumedType ?? '' };
}

async function main(): Promise<void> {
  const [command, a, b] = process.argv.slice(2);
  let result: Record<string, string>;
  if (command === 'pay' && a !== undefined && b !== undefined) result = await pay(a, b);
  else if (command === 'state' && a !== undefined) result = await state(a);
  else throw new Error('usage: received-fixtures pay <amount> <name> | state <code>');
  process.stdout.write(`FIXTURE ${JSON.stringify(result)}\n`);
}

/** Runs one of the tools above from a test and returns its answer. */
export function receivedTool(...args: string[]): Record<string, string> {
  const output = execFileSync('pnpm', ['exec', 'tsx', 'e2e/support/received-fixtures.ts', ...args], { env: { ...process.env, ...e2eEnvironment() }, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const line = output.split('\n').find((l) => l.startsWith('FIXTURE '));
  if (line === undefined) throw new Error(`the received-payment tool printed nothing usable: ${output.slice(-500)}`);
  return JSON.parse(line.slice('FIXTURE '.length)) as Record<string, string>;
}

if (process.argv[1]?.endsWith('received-fixtures.ts') === true) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
