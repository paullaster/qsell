import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import type * as Schema from '@/server/db/drizzle/schema';
import type * as Sys from '@/server/domains/dimensions/system-dimensions';
import type * as Branches from '@/server/domains/branches/repository';
import type * as Seeders from '@/server/seeders';
import type * as Dims from '@/server/domains/dimensions/write-service';

/**
 * The seeders and the Company and Branch dimensions against a real database (rule 33).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 * The seeders are run on the installation's own company, twice, and must change nothing the second time. Everything that edits
 * uses a company of its own made here, so no other test sees it.
 */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === '')('seeders and the company and branch dimensions (database)', () => {
  let db: typeof Db;
  let schema: typeof Schema;
  let sys: typeof Sys;
  let repoMod: typeof Branches;
  let writeMod: typeof Dims;
  let seeders: typeof Seeders;
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let companyId: string;
  let branches: Branches.BranchRepository;

  const values = async (optionString: string) => {
    const { eq, and } = await import('drizzle-orm');
    const dim = (await db.select().from(schema.dimensions).where(and(eq(schema.dimensions.companyId, companyId), eq(schema.dimensions.optionString, optionString))))[0];
    if (!dim) return { dim: null, rows: [] as Schema.DimensionValueRow[] };
    return { dim, rows: await db.select().from(schema.dimensionValues).where(eq(schema.dimensionValues.dimensionId, dim.id)) };
  };
  const company = async () => {
    const { eq } = await import('drizzle-orm');
    const row = (await db.select().from(schema.companySettings).where(eq(schema.companySettings.id, companyId)))[0];
    if (!row) throw new Error('company gone');
    return row;
  };

  beforeAll(async () => {
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    sys = await import('@/server/domains/dimensions/system-dimensions');
    repoMod = await import('@/server/domains/branches/repository');
    writeMod = await import('@/server/domains/dimensions/write-service');
    seeders = await import('@/server/seeders');
    const made = await db
      .insert(schema.companySettings)
      .values({ legalName: `Seed Legal ${tag}`, tradingName: `Seed ${tag}`, email: `s-${tag}@example.test`, phone: '0', streetAddress: '1', city: 'N', countyOrState: 'N', postalCode: '0', kraPin: `P${tag}`, isActive: false })
      .returning();
    companyId = made[0]?.id ?? '';
    branches = new repoMod.BranchRepository(db);
  });

  it('the installation seeders can be run again and again and change nothing', async () => {
    const ownId = (await seeders.runSeeders(db)).companyId;
    const count = async () => {
      const dims = (await db.select().from(schema.dimensions)).filter((d) => d.companyId === ownId);
      const ids = new Set(dims.map((d) => d.id));
      return {
        dimensions: dims.length,
        values: (await db.select().from(schema.dimensionValues)).filter((v) => ids.has(v.dimensionId)).length,
        branches: (await db.select().from(schema.branches)).filter((b) => b.companyId === ownId).length,
      };
    };
    const first = await count();
    await seeders.runSeeders(db);
    await seeders.runSeeders(db);
    expect(await count()).toEqual(first);
    const hq = (await db.select().from(schema.branches)).filter((b) => b.isHq && b.companyId === ownId);
    expect(hq).toHaveLength(1);
  });

  it('the company is one value on the Company dimension and follows company setup', async () => {
    await sys.syncCompanyValue(db, await company());
    await sys.syncCompanyValue(db, await company());
    const first = await values('company');
    const dim = first.dim;
    let rows = first.rows;
    expect(dim?.isSystem).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: `Seed ${tag}`, description: `Seed Legal ${tag}`, linkedCompanyId: companyId, isSystem: true });

    const { eq } = await import('drizzle-orm');
    const [updated] = await db.update(schema.companySettings).set({ tradingName: 'Renamed', legalName: 'Renamed Legal Ltd', code: `NEW_${tag}` }).where(eq(schema.companySettings.id, companyId)).returning();
    if (!updated) throw new Error('no update');
    await sys.syncCompanyValue(db, updated);
    ({ rows } = await values('company'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Renamed', description: 'Renamed Legal Ltd', code: `NEW_${tag}` });
  });

  it('the company dimension takes no other value, and the company value is changed in setup only', async () => {
    const { dim, rows } = await values('company');
    const write = new writeMod.DimensionWriteService(new (await import('@/server/domains/dimensions/repository')).DimensionRepository(db), branches, db);
    await expect(write.createValue({ dimensionId: dim?.id ?? '', code: 'OTHER', name: 'Other' })).rejects.toThrow(/holds the company only/);
    await expect(write.updateValue(rows[0]?.id ?? '', { name: 'By hand' })).rejects.toThrow(/Company setup/);
    await expect(write.deleteValue(rows[0]?.id ?? '')).rejects.toThrow(/part of the system/);
    await expect(write.deleteDimension(dim?.id ?? '')).rejects.toThrow(/part of the system/);
  });

  it('a branch made on the Branches screen becomes a value, and an edit follows it', async () => {
    const hq = await branches.create({ companyId, code: `HQ${tag}`, name: 'Head Office', isHq: true, isDefault: true, isActive: true });
    const second = await branches.create({ companyId, code: `NYR${tag}`, name: 'Nairobi', isActive: true });
    let { rows } = await values('branch');
    expect(rows.map((r) => r.code).sort()).toEqual([`HQ${tag}`, `NYR${tag}`].sort());
    expect(rows.find((r) => r.linkedBranchId === hq.id)?.isSystem).toBe(true);
    expect(rows.find((r) => r.linkedBranchId === second.id)?.isSystem).toBe(false);

    await branches.update(second.id, { name: 'Nairobi West', code: `NRW${tag}` });
    ({ rows } = await values('branch'));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.linkedBranchId === second.id)).toMatchObject({ name: 'Nairobi West', code: `NRW${tag}` });

    await branches.update(second.id, { isActive: false });
    ({ rows } = await values('branch'));
    expect(rows.find((r) => r.linkedBranchId === second.id)?.isActive).toBe(false);
  });

  it('a value made on the Branch dimension becomes a branch, once', async () => {
    const { dim } = await values('branch');
    const write = new writeMod.DimensionWriteService(new (await import('@/server/domains/dimensions/repository')).DimensionRepository(db), branches, db);
    const made = await write.createValue({ dimensionId: dim?.id ?? '', code: `MSA${tag}`, name: 'Mombasa' });
    const branch = await branches.getByCode(companyId, `MSA${tag}`);
    expect(branch?.name).toBe('Mombasa');
    expect(made.linkedBranchId).toBe(branch?.id);
    const { rows } = await values('branch');
    expect(rows.filter((r) => r.code === `MSA${tag}`)).toHaveLength(1);

    await write.updateValue(made.id, { name: 'Mombasa Island' });
    expect((await branches.getById(branch?.id ?? ''))?.name).toBe('Mombasa Island');
  });

  it('the head office moves to another branch, there is only ever one, and it cannot be switched off', async () => {
    const mombasa = await branches.getByCode(companyId, `MSA${tag}`);
    const before = await branches.getHq(companyId);
    expect(before?.code).toBe(`HQ${tag}`);
    await branches.update(mombasa?.id ?? '', { isHq: true });
    const all = await branches.listByCompany(companyId);
    expect(all.filter((b) => b.isHq).map((b) => b.code)).toEqual([`MSA${tag}`]);
    const { rows } = await values('branch');
    expect(rows.filter((r) => r.isSystem).map((r) => r.code)).toEqual([`MSA${tag}`]);

    await expect(branches.update(mombasa?.id ?? '', { isActive: false })).rejects.toThrow(/head office/);
    await expect(branches.update(mombasa?.id ?? '', { isHq: false })).rejects.toThrow(/always a head office/);
    const write = new writeMod.DimensionWriteService(new (await import('@/server/domains/dimensions/repository')).DimensionRepository(db), branches, db);
    const value = rows.find((r) => r.code === `MSA${tag}`);
    await expect(write.deleteValue(value?.id ?? '')).rejects.toThrow(/part of the system/);
  });

  it('the database refuses two head offices', async () => {
    const all = await branches.listByCompany(companyId);
    const other = all.find((b) => !b.isHq);
    const { eq } = await import('drizzle-orm');
    await expect(db.update(schema.branches).set({ isHq: true }).where(eq(schema.branches.id, other?.id ?? ''))).rejects.toThrow();
  });

  it('a branch that was never given a value is given one when the sync runs', async () => {
    const [orphan] = await db.insert(schema.branches).values({ companyId, code: `ORP${tag}`, name: 'Orphan', isActive: true }).returning();
    if (!orphan) throw new Error('no branch');
    await db.transaction((tx) => sys.syncAllSystemValues(tx, companyId));
    await db.transaction((tx) => sys.syncAllSystemValues(tx, companyId));
    const { rows } = await values('branch');
    expect(rows.filter((r) => r.linkedBranchId === orphan.id)).toHaveLength(1);
  });
});
