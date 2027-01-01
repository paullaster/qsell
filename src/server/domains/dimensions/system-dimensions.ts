import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  branches,
  companySettings,
  dimensions,
  dimensionValues,
  type BranchRow,
  type CompanySettingsRow,
  type DimensionRow,
} from '@/server/db/drizzle/schema';
import { has, orElse } from '@/lib/values';

/** A database, or a transaction on it. */
export type Executor = Pick<DrizzleDb, 'select' | 'insert' | 'update' | 'execute'>;

/**
 * The two dimensions every installation has. The company is one value, the branches are one value each. Both are kept in step
 * with the records a person edits (company setup, branches), by the code that saves those records, in the same transaction.
 */
export const SYSTEM_DIMENSIONS = {
  company: { code: 'COMPANY', name: 'Company', optionString: 'company' },
  branch: { code: 'BRANCH', name: 'Branch', optionString: 'branch' },
} as const;

type SystemDimension = (typeof SYSTEM_DIMENSIONS)[keyof typeof SYSTEM_DIMENSIONS];

/** Dimension value codes are upper case with underscores, as the dimensions screen writes them. */
export const valueCodeOf = (code: string): string => code.trim().toUpperCase().replace(/\s+/g, '_');

/** A short code for a company that has not chosen one: its trading name in capitals, as long as a code may be. */
export function deriveCompanyCode(name: string): string {
  const slug = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20)
    .replace(/_+$/g, '');
  return slug === '' ? 'COMPANY' : slug;
}

async function lockCompany(db: Executor, companyId: string): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`system_dimensions:${companyId}`}))`);
}

/**
 * Finds the company's dimension for this meaning (by its option string, then by its code, so one a person already made is
 * adopted rather than doubled), or makes it. Only the fields the system owns are written.
 */
export async function ensureSystemDimension(
  db: Executor,
  companyId: string,
  spec: SystemDimension,
): Promise<DimensionRow> {
  await lockCompany(db, companyId);
  const byOption = await db
    .select()
    .from(dimensions)
    .where(and(eq(dimensions.companyId, companyId), eq(dimensions.optionString, spec.optionString)))
    .limit(1);
  const found =
    byOption[0] ??
    (
      await db
        .select()
        .from(dimensions)
        .where(and(eq(dimensions.companyId, companyId), eq(dimensions.code, spec.code)))
        .limit(1)
    )[0];
  if (found) {
    if (found.isSystem && found.optionString === spec.optionString) return found;
    const [adopted] = await db
      .update(dimensions)
      .set({ isSystem: true, optionString: spec.optionString, updatedAt: new Date() })
      .where(eq(dimensions.id, found.id))
      .returning();
    return adopted ?? found;
  }
  const [created] = await db
    .insert(dimensions)
    .values({
      companyId,
      code: spec.code,
      name: spec.name,
      optionString: spec.optionString,
      isSystem: true,
    })
    .returning();
  if (!created) throw new Error(`Could not make the ${spec.name} dimension.`);
  return created;
}

/** The company's own value on the Company dimension: its code, its trading name, its legal name. Made if missing, brought up to date if not. */
export async function syncCompanyValue(db: Executor, company: CompanySettingsRow): Promise<void> {
  const dimension = await ensureSystemDimension(db, company.id, SYSTEM_DIMENSIONS.company);
  const code = valueCodeOf(orElse(company.code ?? '', deriveCompanyCode(orElse(company.tradingName, company.legalName))));
  const name = orElse(company.tradingName, company.legalName);
  const owned = {
    dimensionCode: dimension.code,
    code,
    name,
    description: has(company.legalName) && company.legalName !== name ? company.legalName : null,
    isActive: company.isActive,
    isSystem: true,
    updatedAt: new Date(),
  };
  const linked = await db
    .select({ id: dimensionValues.id })
    .from(dimensionValues)
    .where(eq(dimensionValues.linkedCompanyId, company.id))
    .limit(1);
  if (linked[0]) {
    await db.update(dimensionValues).set(owned).where(eq(dimensionValues.id, linked[0].id));
    return;
  }
  const sameCode = await db
    .select({ id: dimensionValues.id })
    .from(dimensionValues)
    .where(and(eq(dimensionValues.dimensionId, dimension.id), eq(dimensionValues.code, code)))
    .limit(1);
  if (sameCode[0]) {
    await db
      .update(dimensionValues)
      .set({ ...owned, linkedCompanyId: company.id })
      .where(eq(dimensionValues.id, sameCode[0].id));
    return;
  }
  await db.insert(dimensionValues).values({ ...owned, dimensionId: dimension.id, linkedCompanyId: company.id });
}

/** A branch's value on the Branch dimension: same code, same name, active as the branch is. Made if missing, brought up to date if not. */
export async function syncBranchValue(db: Executor, branch: BranchRow): Promise<void> {
  const dimension = await ensureSystemDimension(db, branch.companyId, SYSTEM_DIMENSIONS.branch);
  const owned = {
    dimensionCode: dimension.code,
    code: valueCodeOf(branch.code),
    name: branch.name,
    isActive: branch.isActive,
    linkedBranchId: branch.id,
    isSystem: branch.isHq,
    updatedAt: new Date(),
  };
  const linked = await db
    .select({ id: dimensionValues.id })
    .from(dimensionValues)
    .where(and(eq(dimensionValues.dimensionId, dimension.id), eq(dimensionValues.linkedBranchId, branch.id)))
    .limit(1);
  if (linked[0]) {
    await db.update(dimensionValues).set(owned).where(eq(dimensionValues.id, linked[0].id));
    return;
  }
  const sameCode = await db
    .select({ id: dimensionValues.id })
    .from(dimensionValues)
    .where(and(eq(dimensionValues.dimensionId, dimension.id), eq(dimensionValues.code, owned.code)))
    .limit(1);
  if (sameCode[0]) {
    await db.update(dimensionValues).set(owned).where(eq(dimensionValues.id, sameCode[0].id));
    return;
  }
  await db.insert(dimensionValues).values({ ...owned, dimensionId: dimension.id });
}

/** Every branch of the company has its value, and the company has its own. Safe to run at any time, any number of times. */
export async function syncAllSystemValues(db: Executor, companyId: string): Promise<void> {
  const [company] = await db.select().from(companySettings).where(eq(companySettings.id, companyId)).limit(1);
  if (!company) return;
  await syncCompanyValue(db, company);
  const all = await db.select().from(branches).where(eq(branches.companyId, companyId));
  for (const branch of all) await syncBranchValue(db, branch);
}
