import type { DrizzleDb } from '@/server/db/drizzle/client';
import { syncAllSystemValues } from '@/server/domains/dimensions/system-dimensions';
import { seedHeadOffice } from './branches';
import { seedCompany } from './company';

/**
 * Everything a new installation starts with, in order. Each step is idempotent (rule 33 of the project rules): run it as often as
 * you like, after every migration and every deployment, and the result is the same. `pnpm db:seed` runs this.
 */
export async function runSeeders(db: DrizzleDb): Promise<{ companyId: string; done: string[] }> {
  const company = await seedCompany(db);
  const hq = await seedHeadOffice(db, company);
  await db.transaction(async (tx) => {
    await syncAllSystemValues(tx, company.id);
  });
  return { companyId: company.id, done: [`company ${company.code ?? ''}`.trim(), `head office ${hq.code}`, 'company and branch dimensions'] };
}
