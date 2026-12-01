import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as BinActions from './bin-actions';

const { requirePermission } = vi.hoisted(() => ({ requirePermission: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requirePermission,
}));
vi.mock('@/server/domains/finance/action-runner', () => ({
  injectedDelay: () => Promise.resolve(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/**
 * The bin layout actions against a real database, with the permission check stood in for.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('bin layout actions (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  const code = () => `BN${randomUUID().slice(0, 8)}`.toUpperCase();

  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const location = async () => {
    const l = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'Bin test place',
      kind: 'warehouse',
    });
    return l.id;
  };
  const setup = async (id: string, over: Record<string, unknown> = {}) => {
    const r = await actions.saveBinSetupAction(id, { levels: ['Zone', 'Aisle', 'Shelf'], ...over });
    if (!r.ok) throw new Error(r.error);
  };
  const storageType = async () => {
    const r = await actions.binTypesAction();
    if (!r.ok) throw new Error(r.error);
    const type = r.data.types.find((t) => t.isSystem && t.role === 'storage');
    if (type === undefined) throw new Error('no storage type');
    return type.id;
  };
  const layout = async (id: string, patterns: string[], over: Record<string, unknown> = {}) =>
    await actions.createBinLayoutAction(id, { patterns, binTypeId: await storageType(), ...over });
  const page = async (id: string, input: Record<string, unknown> = {}) => {
    const r = await actions.binsPageAction(id, input);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Bin Test Co');
    await c.stockLocations.ensureDefault(companyId);
  });
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  describe('permissions', () => {
    it('asks for viewing on reads and managing on every change', async () => {
      const id = await location();
      await actions.binLocationsAction();
      await actions.binTypesAction();
      await setup(id);
      await actions.binsPageAction(id, {});
      await layout(id, ['A', '01']);
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
        'stock:bins_view',
        'stock:bins_view',
        'stock:bins_manage',
        'stock:bins_view',
        'stock:bins_view',
        'stock:bins_manage',
      ]);
    });

    it('turns a refusal into data and changes nothing', async () => {
      const id = await location();
      const { AccessDeniedError } = await import('@/server/domains/access-control/engine');
      requirePermission.mockRejectedValue(
        new AccessDeniedError('stock:bins_manage', { allowed: false, reason: 'no_grant' } as never),
      );
      expect(await actions.saveBinSetupAction(id, { levels: ['Zone'] })).toMatchObject({
        ok: false,
        forbidden: true,
      });
      requirePermission.mockResolvedValue('user-1');
      expect((await c.stockLocations.get(companyId, id)).binLevels).toBeNull();
    });
  });

  describe('bin types', () => {
    it('makes the ten types once, and stays the same on the next call', async () => {
      const first = await actions.binTypesAction();
      const second = await actions.binTypesAction();
      expect(first.ok && first.data.types.filter((t) => t.isSystem)).toHaveLength(10);
      expect(second.ok && second.data.types.filter((t) => t.isSystem)).toHaveLength(10);
      const quarantine = first.ok
        ? first.data.types.find((t) => t.role === 'quarantine')
        : undefined;
      expect(quarantine?.countsAsAvailable).toBe(false);
    });

    it('adds a type of the company’s own, refuses a repeat, and stops it again', async () => {
      const own = code();
      const made = await actions.createBinTypeAction({
        code: own,
        name: 'Cold store',
        role: 'storage',
      });
      expect(made.ok).toBe(true);
      expect(
        await fail(
          actions.createBinTypeAction({ code: own.toLowerCase(), name: 'Again', role: 'storage' }),
        ),
      ).toMatch(/already exists/i);
      if (!made.ok) throw new Error(made.error);
      expect((await actions.setBinTypeActiveAction(made.data.id, false)).ok).toBe(true);
      const list = await actions.binTypesAction();
      expect(list.ok && list.data.types.find((t) => t.id === made.data.id)?.isActive).toBe(false);
    });

    it('never stops a type that comes with the system', async () => {
      const id = await storageType();
      expect(await fail(actions.setBinTypeActiveAction(id, false))).toMatch(
        /come with the system/i,
      );
    });
  });

  describe('setup of a location', () => {
    it('names the levels, keeps the two choices, and makes the unassigned bin', async () => {
      const id = await location();
      await setup(id, { separator: '.', unavailableHandling: 'locations', picking: 'manual' });
      const l = await c.stockLocations.get(companyId, id);
      expect(l).toMatchObject({
        binLevels: ['Zone', 'Aisle', 'Shelf'],
        binCodeSeparator: '.',
        binUnavailableHandling: 'locations',
        binPicking: 'manual',
        binMode: 'off',
      });
      const top = await page(id);
      expect(top.rows.map((r) => [r.fullCode, r.isSystem, r.isLeaf])).toEqual([
        ['UNASSIGNED', true, true],
      ]);
    });

    it('defaults to marking unsellable stock inside the location and letting the system pick', async () => {
      const id = await location();
      await setup(id);
      expect(await c.stockLocations.get(companyId, id)).toMatchObject({
        binUnavailableHandling: 'column',
        binPicking: 'system',
      });
    });

    it('asked twice makes one unassigned bin', async () => {
      const id = await location();
      await setup(id);
      await setup(id);
      expect((await page(id)).rows).toHaveLength(1);
    });

    it.each([
      ['no levels', { levels: [] }, /between 1 and 5/i],
      ['six levels', { levels: ['a', 'b', 'c', 'd', 'e', 'f'] }, /between 1 and 5/i],
      ['a repeated name', { levels: ['Aisle', 'aisle'] }, /twice/i],
      ['an unknown separator', { levels: ['Zone'], separator: '_' }, /dash, a dot/i],
    ])('refuses %s in words', async (_n, input, words) => {
      const id = await location();
      expect(await fail(actions.saveBinSetupAction(id, input))).toMatch(words);
    });

    it('lets the two choices change once bins exist, but not the level names', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      await setup(id, { picking: 'manual', unavailableHandling: 'locations' });
      expect(await c.stockLocations.get(companyId, id)).toMatchObject({
        binPicking: 'manual',
        binUnavailableHandling: 'locations',
      });
      expect(
        await fail(actions.saveBinSetupAction(id, { levels: ['Room', 'Rack', 'Bin'] })),
      ).toMatch(/already has bins/i);
    });

    it('is refused by the database for a location switched on for bins without levels', async () => {
      const id = await location();
      await expect(
        db
          .update(schema.stockLocations)
          .set({ binMode: 'track' })
          .where(eq(schema.stockLocations.id, id)),
      ).rejects.toThrow();
    });
  });

  describe('the layout wizard', () => {
    it('makes the containers and bins of a pattern', async () => {
      const id = await location();
      await setup(id);
      const preview = await actions.previewBinLayoutAction(id, {
        patterns: ['DRY', '01 to 02', 'A to B'],
      });
      expect(preview).toMatchObject({ ok: true, data: { leaves: 4, total: 7, already: 0 } });
      const made = await layout(id, ['DRY', '01 to 02', 'A to B']);
      expect(made).toMatchObject({ ok: true, data: { made: 4, alreadyThere: 0 } });
      const top = await page(id);
      expect(top.rows.map((r) => r.fullCode)).toEqual(['DRY', 'UNASSIGNED']);
      expect(top.rows.find((r) => r.fullCode === 'DRY')).toMatchObject({
        isLeaf: false,
        childCount: 2,
        binCount: 4,
      });
      const dry = top.rows.find((r) => r.fullCode === 'DRY');
      const aisle = await page(id, { parentId: dry?.id });
      expect(aisle.rows.map((r) => r.fullCode)).toEqual(['DRY-01', 'DRY-02']);
      expect(aisle.trail.map((t) => t.fullCode)).toEqual(['DRY']);
      const bins = await page(id, { query: 'DRY-02' });
      expect(bins.rows.map((r) => r.fullCode)).toEqual(['DRY-02-A', 'DRY-02-B']);
      expect(bins.rows.every((r) => /^B\d{7}$/.test(r.labelCode))).toBe(true);
      expect(bins.totals).toMatchObject({ bins: 4, containers: 3 });
    });

    it('makes nothing new when the same pattern is run again, and adds only what is missing', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01 to 02']);
      expect(await layout(id, ['A', '01 to 02'])).toMatchObject({
        ok: true,
        data: { made: 0, alreadyThere: 2 },
      });
      expect(await layout(id, ['A', '01 to 03'])).toMatchObject({
        ok: true,
        data: { made: 1, alreadyThere: 2 },
      });
    });

    it('numbers the walking order, and carries on after what is already there', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '1 to 2']);
      await layout(id, ['B', '1 to 2']);
      const rows = (await page(id, { query: '-' })).rows;
      expect(rows.map((r) => [r.fullCode, r.pickSequence])).toEqual([
        ['A-1', 1],
        ['A-2', 2],
        ['B-1', 3],
        ['B-2', 4],
      ]);
    });

    it('refuses a bin where a container is, and codes the layout cannot hold', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      expect(await fail(layout(id, ['A']))).toMatch(/already a container/i);
      expect(await fail(layout(id, ['A', '01', '1', '2']))).toMatch(/3 level/i);
      expect(await fail(layout(id, ['A', '9 to 1']))).toMatch(/counts down/i);
      expect(await fail(layout(id, ['A', 'B/C']))).toMatch(/cannot be part/i);
      expect(
        await fail(actions.createBinLayoutAction(id, { patterns: ['A'], binTypeId: randomUUID() })),
      ).toMatch(/bin type could not be found/i);
    });

    it('refuses a layout before the levels are named', async () => {
      const id = await location();
      expect(await fail(layout(id, ['A']))).toMatch(/name the levels/i);
    });

    it('stops at the most bins one run may make', async () => {
      const id = await location();
      await setup(id);
      expect(await fail(layout(id, ['A to Z', '1 to 99', 'A to Z']))).toMatch(/at most 5000/i);
    });

    it('keeps the layout of one location apart from another’s', async () => {
      const one = await location();
      const two = await location();
      await setup(one);
      await setup(two);
      await layout(one, ['A', '01']);
      await layout(two, ['A', '01']);
      expect((await page(one, { query: 'A-01' })).rows).toHaveLength(1);
      expect((await page(two, { query: 'A-01' })).rows).toHaveLength(1);
      expect((await page(one, { query: 'A-01' })).rows[0]?.id).not.toBe(
        (await page(two, { query: 'A-01' })).rows[0]?.id,
      );
    });
  });

  describe('the tree rules in the database', () => {
    it('refuses a node under a bin, the wrong level, and a level deeper than the location names', async () => {
      const id = await location();
      await setup(id, { levels: ['Zone', 'Shelf'] });
      await layout(id, ['A', '1']);
      const rows = (await page(id, { query: 'A-1' })).rows;
      const bin = rows[0];
      const type = await storageType();
      const base = { companyId, locationId: id, binTypeId: type, isLeaf: true };
      await expect(
        db.insert(schema.stockBins).values({
          ...base,
          parentId: bin?.id,
          level: 3,
          segment: 'X',
          fullCode: 'A-1-X',
          path: 'A/1/X',
        }),
      ).rejects.toThrow();
      const top = (await page(id)).rows.find((r) => r.fullCode === 'A');
      await expect(
        db.insert(schema.stockBins).values({
          ...base,
          parentId: top?.id,
          level: 3,
          segment: 'X',
          fullCode: 'A-X',
          path: 'A/X',
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(schema.stockBins).values({
          ...base,
          parentId: null,
          level: 1,
          isLeaf: false,
          binTypeId: null,
          segment: 'Q',
          fullCode: 'Q',
          path: 'Q',
        }),
      ).resolves.toBeDefined();
    });

    it('refuses the same code in the same location twice, whatever the case', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const type = await storageType();
      const top = (await page(id)).rows.find((r) => r.fullCode === 'A');
      await expect(
        db.insert(schema.stockBins).values({
          companyId,
          locationId: id,
          parentId: top?.id,
          level: 2,
          segment: '01',
          fullCode: 'a-01',
          path: 'a/01',
          binTypeId: type,
          isLeaf: true,
        }),
      ).rejects.toThrow();
    });

    it('does not let a bin move to another place in the layout', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const bin = (await page(id, { query: 'A-01' })).rows[0];
      await expect(
        db
          .update(schema.stockBins)
          .set({ level: 3 })
          .where(eq(schema.stockBins.id, bin?.id ?? '')),
      ).rejects.toThrow();
      await expect(
        db
          .update(schema.stockBins)
          .set({ isActive: false })
          .where(sql`${schema.stockBins.isSystem}`),
      ).rejects.toThrow();
    });
  });

  describe('changing one bin', () => {
    const onlyBin = async (id: string) => {
      const bin = (await page(id, { query: 'A-01' })).rows[0];
      if (bin === undefined) throw new Error('no bin');
      return bin;
    };
    const unlocked = { blockInbound: false, blockOutbound: false, blockCount: false };

    it('saves the settings and moves the version on', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const bin = await onlyBin(id);
      const saved = await actions.updateBinAction(bin.id, bin.version, {
        storageClass: 'chilled',
        ranking: 80,
        capacityWeightKg: '250',
        capacityPositions: 2,
        mixing: 'one_lot',
        ...unlocked,
      });
      expect(saved.ok).toBe(true);
      const after = await onlyBin(id);
      expect(after).toMatchObject({
        storageClass: 'chilled',
        ranking: 80,
        capacityWeightKg: 250,
        capacityPositions: 2,
        mixing: 'one_lot',
        version: bin.version + 1,
      });
    });

    it('refuses a change made on an old version, so nobody’s edit is lost', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const bin = await onlyBin(id);
      expect(
        (await actions.updateBinAction(bin.id, bin.version, { ranking: 60, ...unlocked })).ok,
      ).toBe(true);
      expect(
        await fail(actions.updateBinAction(bin.id, bin.version, { ranking: 10, ...unlocked })),
      ).toMatch(/someone else changed/i);
      expect((await onlyBin(id)).ranking).toBe(60);
    });

    it('wants a reason for a block, and shows it on the bin', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const bin = await onlyBin(id);
      expect(
        await fail(
          actions.updateBinAction(bin.id, bin.version, { ...unlocked, blockInbound: true }),
        ),
      ).toMatch(/say why/i);
      expect(
        (
          await actions.updateBinAction(bin.id, bin.version, {
            ...unlocked,
            blockInbound: true,
            blockReason: 'Leaking roof',
          })
        ).ok,
      ).toBe(true);
      expect(await onlyBin(id)).toMatchObject({ blockInbound: true, blockReason: 'Leaking roof' });
    });

    it('refuses nonsense limits and the unassigned bin', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const bin = await onlyBin(id);
      expect(
        await fail(
          actions.updateBinAction(bin.id, bin.version, { ...unlocked, capacityUnits: '-4' }),
        ),
      ).toMatch(/above zero/i);
      expect(
        await fail(
          actions.updateBinAction(bin.id, bin.version, { ...unlocked, storageClass: 'wet' }),
        ),
      ).toMatch(/storage class/i);
      const system = (await page(id)).rows.find((r) => r.isSystem);
      expect(await fail(actions.updateBinAction(system?.id, system?.version, unlocked))).toMatch(
        /made by the system/i,
      );
    });
  });

  describe('renaming, retiring and bringing back', () => {
    it('renames a container and every code under it, and keeps the labels', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01 to 02', 'X']);
      const before = (await page(id, { query: 'A-' })).rows;
      const a = (await page(id)).rows.find((r) => r.fullCode === 'A');
      const done = await actions.renameBinAction(a?.id, 'DRY');
      expect(done).toMatchObject({ ok: true, data: { renamed: 5 } });
      const after = (await page(id, { query: 'DRY-' })).rows;
      expect(after.map((r) => r.fullCode)).toEqual(['DRY-01-X', 'DRY-02-X']);
      expect(after.map((r) => r.labelCode)).toEqual(before.map((r) => r.labelCode));
      expect((await page(id, { query: 'A-' })).rows).toHaveLength(0);
    });

    it('refuses a new code that is taken, and renaming the unassigned bin', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01 to 02']);
      const second = (await page(id, { query: 'A-02' })).rows[0];
      expect(await fail(actions.renameBinAction(second?.id, '01'))).toMatch(/already used/i);
      expect(await fail(actions.renameBinAction(second?.id, 'a/b'))).toMatch(/1 to 12 letters/i);
      const system = (await page(id)).rows.find((r) => r.isSystem);
      expect(await fail(actions.renameBinAction(system?.id, 'X'))).toMatch(/made by the system/i);
    });

    it('retires a container with everything in it, wants a reason, and brings it back', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01 to 03']);
      const a = (await page(id)).rows.find((r) => r.fullCode === 'A');
      expect(await fail(actions.retireBinAction(a?.id, ' '))).toMatch(/say why/i);
      expect(await actions.retireBinAction(a?.id, 'Zone closed')).toMatchObject({
        ok: true,
        data: { retired: 4 },
      });
      expect((await page(id, { query: 'A-' })).rows).toHaveLength(0);
      const withRetired = await page(id, { query: 'A-', showRetired: true });
      expect(withRetired.rows).toHaveLength(3);
      expect(withRetired.rows.every((r) => !r.isActive)).toBe(true);
      expect(await layout(id, ['A', '01'])).toMatchObject({ ok: false });
      expect(await actions.restoreBinAction(a?.id)).toMatchObject({
        ok: true,
        data: { restored: 4 },
      });
      expect((await page(id, { query: 'A-' })).rows).toHaveLength(3);
    });

    it('will not bring back a bin while the container above it is retired', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '01']);
      const a = (await page(id)).rows.find((r) => r.fullCode === 'A');
      await actions.retireBinAction(a?.id, 'Closed');
      const bin = (await page(id, { query: 'A-01', showRetired: true })).rows[0];
      expect(await fail(actions.restoreBinAction(bin?.id))).toMatch(/is retired/i);
    });

    it('never retires the unassigned bin', async () => {
      const id = await location();
      await setup(id);
      const system = (await page(id)).rows.find((r) => r.isSystem);
      expect(await fail(actions.retireBinAction(system?.id, 'Tidy up'))).toMatch(
        /cannot be retired/i,
      );
    });

    it('answers an id that is not there, or not an id, as not found', async () => {
      expect(await fail(actions.retireBinAction(randomUUID(), 'x'))).toMatch(/could not be found/i);
      expect(await fail(actions.renameBinAction('not-an-id', 'A'))).toMatch(/could not be found/i);
    });
  });

  describe('importing a file of bins', () => {
    const preview = async (id: string, text: string) => {
      const r = await actions.previewBinImportAction(id, text);
      if (!r.ok) throw new Error(r.error);
      return r.data;
    };
    const run = async (id: string, text: string) =>
      await actions.importBinsAction(id, { text, binTypeId: await storageType() });

    it('checks first, then makes the bins and the containers above them', async () => {
      const id = await location();
      await setup(id);
      const file =
        'code,type,class,ranking,kg\nDRY-01-A,storage,ambient,70,100\nDRY-01-B,,chilled,,\nDRY-02-A,,,,\n';
      expect(await preview(id, file)).toMatchObject({
        ok: true,
        bins: 3,
        containers: 3,
        already: 0,
      });
      expect(await run(id, file)).toMatchObject({ ok: true, data: { made: 3, alreadyThere: 0 } });
      const rows = (await page(id, { query: 'DRY-' })).rows;
      expect(rows.map((r) => [r.fullCode, r.storageClass, r.ranking, r.pickSequence])).toEqual([
        ['DRY-01-A', 'ambient', 70, 1],
        ['DRY-01-B', 'chilled', 50, 2],
        ['DRY-02-A', 'ambient', 50, 3],
      ]);
      expect(rows[0]?.capacityWeightKg).toBe(100);
      expect((await page(id)).rows.find((r) => r.fullCode === 'DRY')).toMatchObject({
        childCount: 2,
        binCount: 3,
      });
    });

    it('leaves what is there alone when the same file is imported again', async () => {
      const id = await location();
      await setup(id);
      await run(id, 'code\nA-1-1\nA-1-2\n');
      expect(await preview(id, 'code\nA-1-1\nA-1-2\nA-1-3\n')).toMatchObject({
        ok: true,
        bins: 3,
        containers: 0,
        already: 2,
      });
      expect(await run(id, 'code\nA-1-1\nA-1-2\nA-1-3\n')).toMatchObject({
        ok: true,
        data: { made: 1, alreadyThere: 2 },
      });
    });

    it('says what is wrong with the file and makes nothing', async () => {
      const id = await location();
      await setup(id);
      const bad = 'code,type\nA-1,NOPE\nA-1-1-1-1,STORAGE\n';
      expect(await preview(id, bad)).toMatchObject({ ok: false, problemCount: 2 });
      expect(await fail(run(id, bad))).toMatch(/2 problems/i);
      expect((await page(id, { query: 'A-' })).rows).toHaveLength(0);
    });

    it('refuses a bin where a container is, and a bin type that is not the company’s', async () => {
      const id = await location();
      await setup(id);
      await run(id, 'code\nA-1-1\n');
      expect(await fail(run(id, 'code\nA-1\n'))).toMatch(/already a container/i);
      expect(
        await fail(actions.importBinsAction(id, { text: 'code\nB-1\n', binTypeId: randomUUID() })),
      ).toMatch(/choose the bin type/i);
    });

    it('refuses an empty file and a location with no levels', async () => {
      const id = await location();
      expect(await fail(actions.previewBinImportAction(id, 'code\nA\n'))).toMatch(
        /name the levels/i,
      );
      await setup(id);
      expect(await fail(actions.previewBinImportAction(id, ''))).toMatch(/choose a file/i);
    });

    it('asks for managing, not just viewing', async () => {
      const id = await location();
      await setup(id);
      requirePermission.mockClear();
      await actions.previewBinImportAction(id, 'code\nA\n');
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
        'stock:bins_manage',
      ]);
    });
  });

  describe('labels', () => {
    const labels = async (id: string, under?: string) => {
      const r = await actions.binLabelsAction(id, { underId: under });
      if (!r.ok) throw new Error(r.error);
      return r.data;
    };

    it('lists the active bins in walking order, with their label codes, and not the unassigned bin', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['B', '1 to 2']);
      await layout(id, ['A', '1']);
      const all = await labels(id);
      expect(all.labels.map((l) => l.fullCode)).toEqual(['B-1', 'B-2', 'A-1']);
      expect(all.labels.every((l) => /^B\d{7}$/.test(l.labelCode))).toBe(true);
      expect(all.more).toBe(false);
    });

    it('can be limited to one container, and leaves out retired bins', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '1 to 3']);
      await layout(id, ['B', '1']);
      const a = (await page(id)).rows.find((r) => r.fullCode === 'A');
      expect((await labels(id, a?.id)).labels.map((l) => l.fullCode)).toEqual([
        'A-1',
        'A-2',
        'A-3',
      ]);
      const two = (await page(id, { query: 'A-2' })).rows[0];
      await actions.retireBinAction(two?.id, 'Gone');
      const after = await labels(id, a?.id);
      expect(after.labels.map((l) => l.fullCode)).toEqual(['A-1', 'A-3']);
      expect(after.scope).toBe('A');
    });

    it('does not hand out the bins of another location', async () => {
      const one = await location();
      const two = await location();
      await setup(one);
      await setup(two);
      await layout(one, ['A', '1']);
      const a = (await page(one)).rows.find((r) => r.fullCode === 'A');
      expect(await fail(actions.binLabelsAction(two, { underId: a?.id }))).toMatch(
        /could not be found/i,
      );
    });

    it('asks only for viewing', async () => {
      const id = await location();
      requirePermission.mockClear();
      await actions.binLabelsAction(id, {});
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual(['stock:bins_view']);
    });
  });

  describe('the map', () => {
    const map = async (id: string, under?: string) => {
      const r = await actions.binMapAction(id, { underId: under });
      if (!r.ok) throw new Error(r.error);
      return r.data;
    };

    it('gives the bins with what the map needs, in walking order, without the unassigned bin', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '1 to 2']);
      const bin = (await page(id, { query: 'A-2' })).rows[0];
      await actions.updateBinAction(bin?.id, bin?.version, {
        capacityPositions: 4,
        blockInbound: true,
        blockOutbound: false,
        blockCount: false,
        blockReason: 'Wet floor',
      });
      const r = await map(id);
      expect(r.bins.map((b) => b.fullCode)).toEqual(['A-1', 'A-2']);
      expect(r.bins[1]).toMatchObject({
        capacityPositions: 4,
        usedPositions: 0,
        blockInbound: true,
        blockReason: 'Wet floor',
        isActive: true,
        storageClass: 'ambient',
      });
      expect(r.more).toBe(false);
    });

    it('keeps retired bins, so the holes show, and can be limited to one container', async () => {
      const id = await location();
      await setup(id);
      await layout(id, ['A', '1 to 2']);
      await layout(id, ['B', '1']);
      const a = (await page(id)).rows.find((r) => r.fullCode === 'A');
      await actions.retireBinAction((await page(id, { query: 'A-2' })).rows[0]?.id, 'Gone');
      const r = await map(id, a?.id);
      expect(r.bins.map((b) => [b.fullCode, b.isActive])).toEqual([
        ['A-1', true],
        ['A-2', false],
      ]);
      expect(r.scope).toBe('A');
    });

    it('does not hand out the bins of another location, and asks only for viewing', async () => {
      const one = await location();
      const two = await location();
      await setup(one);
      await setup(two);
      await layout(one, ['A', '1']);
      const a = (await page(one)).rows.find((r) => r.fullCode === 'A');
      expect(await fail(actions.binMapAction(two, { underId: a?.id }))).toMatch(
        /could not be found/i,
      );
      requirePermission.mockClear();
      await actions.binMapAction(one, {});
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual(['stock:bins_view']);
    });
  });
});
