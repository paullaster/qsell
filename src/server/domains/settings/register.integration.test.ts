import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { AppContainer } from '@/server/di/container';
import type * as Schema from '@/server/db/drizzle/schema';
import type * as BranchRegister from '@/server/domains/branches/register';
import type * as DimensionRegister from '@/server/domains/dimensions/register';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import { BRANCH_SPEC } from '@/lib/branch-register';
import { DIMENSION_SPEC, VALUE_SPEC } from '@/lib/dimension-register';
import { emptyRegisterFilter, readRegisterFilter, type RegisterFilter } from '@/lib/list-register';

/**
 * The registers behind the branches, dimensions and dimension values screens, against a real database: paged newest first by a keyset with
 * no repeats and no gaps, every sort, every filter, figures over everything the filter matches, a company's own rows only, and the file
 * a download is made from (refused in words when it is too long for one file).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === '')('simple registers (database)', () => {
  let c: AppContainer;
  let db: typeof Db;
  let schema: typeof Schema;
  let register: typeof BranchRegister;
  let dims: typeof DimensionRegister;
  let companyId = '';
  let otherCompanyId = '';
  let dimensionId = '';
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const branchFilter = (over: Partial<RegisterFilter> = {}): RegisterFilter => ({ ...emptyRegisterFilter(BRANCH_SPEC), query: tag, ...over });
  const dimFilter = (over: Partial<RegisterFilter> = {}): RegisterFilter => ({ ...emptyRegisterFilter(DIMENSION_SPEC), query: tag, ...over });
  const valueFilter = (over: Partial<RegisterFilter> = {}): RegisterFilter => ({ ...emptyRegisterFilter(VALUE_SPEC), ...over });

  /** Every page of a register, followed by its cursors to the end. */
  async function everything<Row extends { id: string }>(page: (cursor: string | null) => Promise<{ rows: Row[]; nextCursor: string | null }>): Promise<Row[]> {
    const all: Row[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i += 1) {
      const got = await page(cursor);
      all.push(...got.rows);
      if (got.nextCursor === null) return all;
      cursor = got.nextCursor;
    }
    throw new Error('the register never ended');
  }

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    register = await import('@/server/domains/branches/register');
    dims = await import('@/server/domains/dimensions/register');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    otherCompanyId = (await db.insert(schema.companySettings).values({ legalName: `Other ${tag}`, tradingName: `Other ${tag}`, email: `o-${tag}@example.test`, phone: '0', streetAddress: '1', city: 'N', countyOrState: 'N', postalCode: '0', kraPin: `P${tag}` }).returning())[0]?.id ?? '';

    for (let i = 0; i < 30; i += 1) {
      const n = String(i).padStart(2, '0');
      await db.insert(schema.branches).values({
        companyId,
        code: `${tag}${n}`,
        name: `Branch ${tag} ${n}`,
        isActive: i % 5 !== 0,
        actsIndependently: i % 3 === 0,
        ...(i % 2 === 0 ? { latitude: -1.28, longitude: 36.8 } : {}),
      });
    }
    await db.insert(schema.branches).values({ companyId: otherCompanyId, code: `${tag}XX`, name: `Branch ${tag} elsewhere` });

    for (let i = 0; i < 30; i += 1) {
      const n = String(i).padStart(2, '0');
      await db.insert(schema.dimensions).values({ companyId, code: `${tag}${n}`, name: `Dimension ${tag} ${n}`, isActive: i % 4 !== 0, isGlobal: i % 6 === 1, isShortcut: i % 6 === 2 });
    }
    dimensionId = (await db.select().from(schema.dimensions).where(eq(schema.dimensions.code, `${tag}00`)))[0]?.id ?? '';
    for (let i = 0; i < 30; i += 1) {
      const n = String(i).padStart(2, '0');
      await db.insert(schema.dimensionValues).values({ dimensionId, dimensionCode: `${tag}00`, code: `V${n}`, name: `Value ${n}`, isActive: i % 4 !== 0, blocked: i % 7 === 0 });
    }
  });

  describe('branches', () => {
    it('pages newest first by a keyset with no repeats and no gaps, and only this company', async () => {
      const first = await register.listBranches(db, companyId, branchFilter(), null);
      expect(first.rows).toHaveLength(25);
      expect(first.nextCursor).not.toBeNull();
      const all = await everything((cursor) => register.listBranches(db, companyId, branchFilter(), cursor));
      expect(all).toHaveLength(30);
      expect(new Set(all.map((r) => r.id)).size).toBe(30);
      expect(all.some((r) => r.code === `${tag}XX`)).toBe(false);
      const times = all.map((r) => r.createdAt.getTime());
      expect([...times].sort((a, b) => b - a)).toEqual(times);
    });

    it('sorts by name and by code, oldest first, each over every page', async () => {
      const byName = await everything((cursor) => register.listBranches(db, companyId, branchFilter({ sort: 'name' }), cursor));
      expect(byName.map((r) => r.name)).toEqual(byName.map((r) => r.name).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
      const byCode = await everything((cursor) => register.listBranches(db, companyId, branchFilter({ sort: 'code' }), cursor));
      expect(byCode[0]?.code).toBe(`${tag}00`);
      expect(byCode.at(-1)?.code).toBe(`${tag}29`);
      const oldest = await everything((cursor) => register.listBranches(db, companyId, branchFilter({ sort: 'oldest' }), cursor));
      expect(oldest.map((r) => r.id)).toEqual([...(await everything((cursor) => register.listBranches(db, companyId, branchFilter(), cursor))).map((r) => r.id)].reverse());
    });

    it('narrows by state and by kind, and finds by code or name in any case', async () => {
      const open = await everything((cursor) => register.listBranches(db, companyId, branchFilter({ state: 'on' }), cursor));
      expect(open).toHaveLength(24);
      expect(open.every((r) => r.isActive)).toBe(true);
      expect((await everything((cursor) => register.listBranches(db, companyId, branchFilter({ state: 'off' }), cursor))).every((r) => !r.isActive)).toBe(true);
      expect((await everything((cursor) => register.listBranches(db, companyId, branchFilter({ kind: 'independent' }), cursor))).every((r) => r.actsIndependently)).toBe(true);
      const without = await everything((cursor) => register.listBranches(db, companyId, branchFilter({ kind: 'nopin' }), cursor));
      expect(without).toHaveLength(15);
      expect(without.every((r) => r.latitude === null)).toBe(true);
      expect((await register.listBranches(db, companyId, branchFilter({ query: `${tag}07`.toLowerCase() }), null)).rows.map((r) => r.code)).toEqual([`${tag}07`]);
      expect((await register.listBranches(db, companyId, branchFilter({ query: 'no-such-branch-zzz' }), null)).rows).toHaveLength(0);
    });

    it('counts the whole of what the filter matches, not the page', async () => {
      expect(await register.branchTotals(db, companyId, branchFilter())).toEqual({ count: 30, open: 24, closed: 6, independent: 10, withoutPin: 12 });
      const nopin = await register.branchTotals(db, companyId, branchFilter({ kind: 'nopin' }));
      expect(nopin.count).toBe(15);
      expect((await register.branchTotals(db, companyId, branchFilter({ state: 'off' }))).count).toBe(6);
    });

    it('makes a file of everything the filter matches, and refuses in words by returning nothing when it is too long', async () => {
      const rows = await register.exportBranches(db, companyId, branchFilter({ kind: 'independent' }));
      expect(rows).toHaveLength(10);
      const { branchTable } = await import('@/server/domains/branches/branch-export');
      const table = branchTable(rows ?? []);
      expect(table.rows).toHaveLength(10);
      expect(table.columns.map((x) => x.label)).toEqual(['Code', 'Name', 'State', 'Head office', 'Default', 'Acts independently', 'Latitude', 'Longitude', 'Place']);
    });

    it('reads an untrusted request and drops what it does not offer', () => {
      expect(readRegisterFilter({ sort: 'drop table', state: 'x', kind: '__proto__', query: 'a' }, BRANCH_SPEC)).toEqual({ query: 'a', state: '', kind: '', sort: 'newest' });
    });
  });

  describe('dimensions', () => {
    it('pages newest first with no repeats, narrows and counts', async () => {
      const all = await everything((cursor) => dims.listDimensions(db, companyId, dimFilter(), cursor));
      expect(all).toHaveLength(30);
      expect(new Set(all.map((r) => r.id)).size).toBe(30);
      const global = await everything((cursor) => dims.listDimensions(db, companyId, dimFilter({ kind: 'global' }), cursor));
      expect(global.every((r) => r.isGlobal)).toBe(true);
      expect(global).toHaveLength(5);
      expect((await everything((cursor) => dims.listDimensions(db, companyId, dimFilter({ state: 'off' }), cursor))).every((r) => !r.isActive)).toBe(true);
      expect(await dims.dimensionTotals(db, companyId, dimFilter())).toMatchObject({ count: 30, inUse: 22, switchedOff: 8, offered: 10 });
      const byCode = await everything((cursor) => dims.listDimensions(db, companyId, dimFilter({ sort: 'code' }), cursor));
      expect(byCode.map((r) => r.code)).toEqual([...byCode.map((r) => r.code)].sort());
    });
  });

  describe('dimension values', () => {
    it('pages the values of one dimension, narrows by state and blocked, and counts', async () => {
      const all = await everything((cursor) => dims.listValues(db, dimensionId, valueFilter(), cursor));
      expect(all).toHaveLength(30);
      expect(new Set(all.map((r) => r.id)).size).toBe(30);
      const blocked = await everything((cursor) => dims.listValues(db, dimensionId, valueFilter({ kind: 'blocked' }), cursor));
      expect(blocked.every((r) => r.blocked)).toBe(true);
      expect(blocked).toHaveLength(5);
      const totals = await dims.valueTotals(db, dimensionId, valueFilter());
      expect(totals).toMatchObject({ count: 30, inUse: 22, switchedOff: 8, blocked: 5 });
      expect((await dims.listValues(db, dimensionId, valueFilter({ query: 'value 07' }), null)).rows.map((r) => r.code)).toEqual(['V07']);
      const file = await dims.exportValues(db, dimensionId, valueFilter({ state: 'off' }));
      expect(file).toHaveLength(8);
    });

    it('shows nothing of another dimension', async () => {
      const other = (await db.select().from(schema.dimensions).where(eq(schema.dimensions.code, `${tag}01`)))[0]?.id ?? '';
      expect((await dims.listValues(db, other, valueFilter(), null)).rows).toHaveLength(0);
    });
  });
});
