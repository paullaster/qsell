/**
 * Creates and updates the records a new installation starts with (the company, its head office, the Company and Branch
 * dimensions and their values). Run after `pnpm db:migrate`, on install and on every deployment. Safe to run again.
 */
/* eslint-disable no-console -- a CLI: printing the result is its whole job */
import 'dotenv/config';

async function main(): Promise<void> {
  const { drizzleDb } = await import('@/server/db/drizzle/client');
  const { runSeeders } = await import('@/server/seeders');
  for (const line of (await runSeeders(drizzleDb)).done) console.log(`seeded: ${line}`);
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
