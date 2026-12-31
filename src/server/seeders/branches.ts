import { and, asc, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { branches, type BranchRow, type CompanySettingsRow } from '@/server/db/drizzle/schema';
import { BranchRepository, OrganizationRepository } from '@/server/domains/branches/repository';
import { orElse } from '@/lib/values';

/**
 * The company's organisation and its head office. A company with no branch gets one (code HQ, "Head Office"). A company that
 * already has branches but never named a head office gets the one its work already runs through (its default branch, else the
 * oldest). Once a head office exists this changes nothing, so a person's choice is never moved. The branch's value on the
 * Branch dimension is made by the branch's own save.
 */
export async function seedHeadOffice(db: DrizzleDb, company: CompanySettingsRow): Promise<BranchRow> {
  const organizations = new OrganizationRepository(db);
  const repo = new BranchRepository(db);
  const { branch } = await organizations.ensureDefaultOrgAndBranch(company.id, orElse(company.tradingName, company.legalName));
  const hq = await repo.getHq(company.id);
  if (hq) return hq;
  const [oldest] = await db
    .select()
    .from(branches)
    .where(and(eq(branches.companyId, company.id), eq(branches.isActive, true)))
    .orderBy(asc(branches.createdAt))
    .limit(1);
  const chosen = branch.isActive ? branch : (oldest ?? branch);
  return await repo.update(chosen.id, { isHq: true });
}
