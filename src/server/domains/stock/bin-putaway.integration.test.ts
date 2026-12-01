import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as BinActions from './bin-actions';
import { settleFinanceBacklog } from './test-support';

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
 * Put-away rules (slice B-3) against a real database: writing, trying, publishing and stopping rules, and arriving stock following
 * them. Rules are per company, so each test stops what the last one left in use.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('put-away rules (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `PA${randomUUID().slice(0, 8)}`.toUpperCase();

  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const product = async (over: Record<string, unknown> = {}) => {
    const id = `prod_pa_${randomUUID()}`;
    madeProducts.push(id);
    await db
      .insert(schema.products)
      .values({
        id,
        sku: `PA-${randomUUID().slice(0, 8)}`.toUpperCase(),
        stockCode: `PAS-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name: 'Maize flour',
        slug: `pa-${randomUUID()}`,
        itemTypeId: itemType,
        price: '1',
        stockQuantity: 0,
        ...over,
      });
    return id;
  };
  const receive = async (
    loc: string,
    productId: string,
    quantity: number,
    type: 'receipt' | 'sale_return' = 'receipt',
  ) => {
    const line = randomUUID();
    await db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId: loc,
        type,
        quantity,
        documentType: 'test',
        documentId: line,
        documentLineId: line,
        actor: { type: 'job' },
      }),
    );
  };
  const inBins = async (loc: string, productId: string) => {
    const rows = [
      ...(await db.execute<{ bin: string; q: string }>(
        sql`SELECT b.full_code AS bin, sb.on_hand AS q FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${productId} AND sb.on_hand > 0 ORDER BY b.full_code`,
      )),
    ];
    return rows.map((r) => `${r.bin}:${String(Number(r.q))}`);
  };
  /** A location switched on for bins: aisle A (A-1, A-2) and aisle B (B-1, B-2), all storage. */
  const place = async () => {
    const l = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'Put-away test place',
      kind: 'warehouse',
    });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const storage = ok(await actions.binTypesAction()).data.types.find(
      (t) => t.isSystem && t.role === 'storage',
    )?.id;
    ok(
      await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 2'], binTypeId: storage }),
    );
    ok(
      await actions.createBinLayoutAction(l.id, { patterns: ['B', '1 to 2'], binTypeId: storage }),
    );
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  const binRow = async (loc: string, full: string) => {
    const row = ok(await actions.binsPageAction(loc, { query: full })).data.rows.find(
      (r) => r.fullCode === full,
    );
    if (row === undefined) throw new Error(`no bin ${full}`);
    return row;
  };
  const limit = async (loc: string, full: string, units: number) => {
    const row = await binRow(loc, full);
    ok(
      await actions.updateBinAction(row.id, row.version, {
        capacityUnits: units,
        blockInbound: false,
        blockOutbound: false,
        blockCount: false,
      }),
    );
  };
  const publish = async (input: Record<string, unknown>) => {
    const made = ok(await actions.savePutawayRuleAction('', { sequence: 10, ...input }));
    ok(await actions.publishPutawayRuleAction(made.data.id));
    return made.data.id;
  };
  const stopAll = async () => {
    for (const r of ok(await actions.putawayRulesAction({})).data.rules)
      if (r.state !== 'retired') await actions.retirePutawayRuleAction(r.id, 'Test over');
  };

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Put-away Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_pa_${randomUUID().slice(0, 6)}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    requirePermission.mockResolvedValue('user-1');
  });
  afterAll(async () => {
    await stopAll();
    if (madeProducts.length > 0)
      await db.delete(schema.products).where(inArray(schema.products.id, madeProducts));
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(async () => {
    requirePermission.mockReset().mockResolvedValue('user-1');
    await stopAll();
  });

  describe('writing rules', () => {
    it('saves a draft that does nothing until it is published, then runs it', async () => {
      const loc = await place();
      const p = await product();
      const made = ok(
        await actions.savePutawayRuleAction('', {
          name: 'Aisle B first',
          method: 'empty_bin',
          sequence: 10,
          target: { pathPrefix: 'B' },
        }),
      );
      await receive(loc, p, 5);
      expect(await inBins(loc, p)).toEqual(['UNASSIGNED:5']);
      ok(await actions.publishPutawayRuleAction(made.data.id));
      await receive(loc, p, 3);
      expect(await inBins(loc, p)).toEqual(['B-1:3', 'UNASSIGNED:5']);
    });

    it('wants the rules permission to change anything, and only viewing to look', async () => {
      requirePermission.mockClear();
      await actions.putawayRulesAction({});
      await actions.savePutawayRuleAction('', { name: 'x', method: 'empty_bin' });
      expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
        'stock:bins_view',
        'stock:bins_rules',
      ]);
    });

    it('refuses what makes no sense, in words', async () => {
      expect(
        await fail(actions.savePutawayRuleAction('', { name: '', method: 'empty_bin' })),
      ).toMatch(/name/i);
      expect(await fail(actions.savePutawayRuleAction('', { name: 'x', method: 'luck' }))).toMatch(
        /how the rule picks/i,
      );
      expect(
        await fail(actions.savePutawayRuleAction('', { name: 'x', method: 'fixed_bin' })),
      ).toMatch(/at least one bin/i);
      expect(
        await fail(
          actions.savePutawayRuleAction('', {
            name: 'x',
            method: 'empty_bin',
            respectCapacity: false,
          }),
        ),
      ).toMatch(/say why/i);
      expect(
        await fail(
          actions.savePutawayRuleAction('', {
            name: 'x',
            method: 'empty_bin',
            conditions: { productIds: ['nope'] },
          }),
        ),
      ).toMatch(/product named in the rule/i);
    });

    it('changes only a draft: a rule in use is copied to a draft, which replaces it when published', async () => {
      const first = await publish({
        name: 'Original',
        method: 'empty_bin',
        target: { pathPrefix: 'A' },
      });
      expect(
        await fail(actions.savePutawayRuleAction(first, { name: 'Changed', method: 'empty_bin' })),
      ).toMatch(/only a draft/i);
      const copy = ok(await actions.copyPutawayRuleToDraftAction(first));
      ok(
        await actions.savePutawayRuleAction(copy.data.id, {
          name: 'Replacement',
          method: 'empty_bin',
          sequence: 10,
          target: { pathPrefix: 'B' },
        }),
      );
      let rules = ok(await actions.putawayRulesAction({})).data.rules;
      expect(rules.filter((r) => r.state === 'active').map((r) => r.name)).toEqual(['Original']);
      ok(await actions.publishPutawayRuleAction(copy.data.id));
      rules = ok(await actions.putawayRulesAction({})).data.rules;
      expect(rules.filter((r) => r.state === 'active').map((r) => r.name)).toEqual(['Replacement']);
      expect(
        ok(await actions.putawayRulesAction({ state: 'retired' })).data.rules.map((r) => r.name),
      ).toContain('Original');
    });

    it('stops a rule only with a reason, and starts the standard rules only when none are in use', async () => {
      const id = await publish({ name: 'Temporary', method: 'empty_bin' });
      expect(await fail(actions.retirePutawayRuleAction(id, ' '))).toMatch(/say why/i);
      ok(await actions.retirePutawayRuleAction(id, 'Not needed'));
      expect(await fail(actions.retirePutawayRuleAction(id, 'Again'))).toMatch(/already stopped/i);
      expect(ok(await actions.startStandardPutawayRulesAction()).data.made).toBe(3);
      expect(await fail(actions.startStandardPutawayRulesAction())).toMatch(/in use already/i);
    });
  });

  describe('trying a rule', () => {
    it('says where an arrival would go and why, and moves nothing', async () => {
      const loc = await place();
      const p = await product();
      await publish({ name: 'Aisle B', method: 'empty_bin', target: { pathPrefix: 'B' } });
      const r = ok(await actions.simulatePutawayAction(loc, { productId: p, quantity: 4 }));
      expect(r.data.parts.map((x) => [x.fullCode, x.quantity, x.ruleName])).toEqual([
        ['B-1', 4, 'Aisle B'],
      ]);
      expect(r.data.parts[0]?.why).toMatch(/empty bin/);
      expect(r.data.unplaced).toBe(0);
      expect(await inBins(loc, p)).toEqual([]);
    });

    it('can include a draft in its place, before it is published', async () => {
      const loc = await place();
      const p = await product();
      const draft = ok(
        await actions.savePutawayRuleAction('', {
          name: 'Draft rule',
          method: 'empty_bin',
          sequence: 5,
          target: { pathPrefix: 'A' },
        }),
      );
      const without = ok(await actions.simulatePutawayAction(loc, { productId: p, quantity: 1 }));
      expect(without.data.parts).toEqual([]);
      const withDraft = ok(
        await actions.simulatePutawayAction(loc, {
          productId: p,
          quantity: 1,
          tryDraftId: draft.data.id,
        }),
      );
      expect(withDraft.data.parts.map((x) => x.fullCode)).toEqual(['A-1']);
    });
  });

  describe('arriving stock following the rules', () => {
    it('splits an arrival across bins by their limits, and sends the rest to the unassigned bin', async () => {
      const loc = await place();
      const p = await product();
      await limit(loc, 'B-1', 4);
      await limit(loc, 'B-2', 3);
      await publish({ name: 'Aisle B', method: 'nearest_to_dock', target: { pathPrefix: 'B' } });
      await receive(loc, p, 10);
      expect(await inBins(loc, p)).toEqual(['B-1:4', 'B-2:3', 'UNASSIGNED:3']);
    });

    it('keeps a product that needs cold storage out of ordinary bins, and uses the rule only for the arrivals it is for', async () => {
      const loc = await place();
      const cold = await product({ storageClass: 'chilled' });
      const plain = await product();
      const row = await binRow(loc, 'B-2');
      ok(
        await actions.updateBinAction(row.id, row.version, {
          storageClass: 'chilled',
          blockInbound: false,
          blockOutbound: false,
          blockCount: false,
        }),
      );
      await publish({ name: 'Anything empty', method: 'empty_bin' });
      await receive(loc, cold, 2);
      await receive(loc, plain, 2);
      expect(await inBins(loc, cold)).toEqual(['B-2:2']);
      expect(await inBins(loc, plain)).toEqual(['A-1:2']);
    });

    it('applies a rule for customer returns only to returns', async () => {
      const loc = await place();
      const p = await product();
      await publish({
        name: 'Returns to B',
        method: 'empty_bin',
        conditions: { documentKinds: ['customer_return'] },
        target: { pathPrefix: 'B' },
      });
      await receive(loc, p, 2);
      await receive(loc, p, 1, 'sale_return');
      expect(await inBins(loc, p)).toEqual(['B-1:1', 'UNASSIGNED:2']);
    });

    it('fills the pick face first, then reserve', async () => {
      const loc = await place();
      const p = await product();
      const a1 = await binRow(loc, 'A-1');
      const pickFace = ok(await actions.binTypesAction()).data.types.find(
        (t) => t.isSystem && t.role === 'pick_face',
      )?.id;
      ok(
        await actions.updateBinAction(a1.id, a1.version, {
          binTypeId: pickFace,
          blockInbound: false,
          blockOutbound: false,
          blockCount: false,
        }),
      );
      ok(
        await actions.createAssignmentAction(loc, {
          productId: p,
          binId: a1.id,
          role: 'pick_face',
          minQuantity: 2,
          maxQuantity: 6,
        }),
      );
      await publish({ name: 'Pick face', method: 'pick_face', sequence: 10 });
      await publish({
        name: 'Reserve',
        method: 'empty_bin',
        sequence: 20,
        target: { pathPrefix: 'B' },
      });
      await receive(loc, p, 10);
      expect(await inBins(loc, p)).toEqual(['A-1:6', 'B-1:4']);
    });

    it('does not change where stock goes when no rule is in use', async () => {
      const loc = await place();
      const p = await product();
      await receive(loc, p, 4);
      expect(await inBins(loc, p)).toEqual(['UNASSIGNED:4']);
    });

    it('keeps the two ledgers in step when an arrival is split', async () => {
      const loc = await place();
      const p = await product();
      await limit(loc, 'A-1', 5);
      await publish({ name: 'Nearest', method: 'nearest_to_dock' });
      await receive(loc, p, 8);
      const [bins] = [
        ...(await db.execute<{ q: string }>(
          sql`SELECT coalesce(sum(on_hand), 0) AS q FROM stock_bin_balances WHERE location_id = ${loc}::uuid AND product_id = ${p}`,
        )),
      ];
      const [there] = [
        ...(await db.execute<{ q: string }>(
          sql`SELECT coalesce(sum(on_hand), 0) AS q FROM stock_balances WHERE location_id = ${loc}::uuid AND product_id = ${p}`,
        )),
      ];
      expect(Number(bins?.q)).toBe(8);
      expect(Number(there?.q)).toBe(8);
      const moved = [
        ...(await db.execute<{ n: string }>(
          sql`SELECT count(*) AS n FROM stock_bin_movements WHERE location_id = ${loc}::uuid AND product_id = ${p} AND kind = 'receipt'`,
        )),
      ];
      expect(Number(moved[0]?.n)).toBe(2);
    });
  });

  it('leaves rules of one location out of another', async () => {
    const one = await place();
    const two = await place();
    const p = await product();
    ok(
      await actions
        .savePutawayRuleAction('', {
          name: 'Only here',
          method: 'empty_bin',
          locationId: one,
          target: { pathPrefix: 'B' },
        })
        .then(async (r) => {
          if (r.ok) await actions.publishPutawayRuleAction(r.data.id);
          return r;
        }),
    );
    await receive(one, p, 1);
    await receive(two, p, 1);
    expect(await inBins(one, p)).toEqual(['B-1:1']);
    expect(await inBins(two, p)).toEqual(['UNASSIGNED:1']);
  });

  it('reads the product’s own settings from the database', async () => {
    const p = await product({ storageClass: 'frozen', velocityClass: 'A' });
    const [row] = await db
      .select({ s: schema.products.storageClass, v: schema.products.velocityClass })
      .from(schema.products)
      .where(eq(schema.products.id, p));
    expect(row).toEqual({ s: 'frozen', v: 'A' });
  });
});
