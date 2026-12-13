import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { has } from '@/lib/values';
import type { LotInput } from '@/lib/lots';
import { businessDate } from '@/server/kernel/numbering/business-date';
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
 * Removal rules, moving a batch between bins, and a category's default bin, against a real database.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

const day = (offset: number): string =>
  new Date(Date.parse(`${businessDate()}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!has(url))('removal rules, batches in bins and category bins (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `RM${randomUUID().slice(0, 8)}`.toUpperCase();
  const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r as Extract<T, { ok: true }>;
  };
  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const product = async (over: Record<string, unknown> = {}) => {
    const id = `prod_rm_${randomUUID()}`;
    madeProducts.push(id);
    await db.insert(schema.products).values({
      id,
      sku: `RM-${randomUUID().slice(0, 8)}`.toUpperCase(),
      stockCode: `RMS-${randomUUID().slice(0, 8)}`.toUpperCase(),
      name: 'Flour 2kg',
      slug: `rm-${randomUUID()}`,
      itemTypeId: itemType,
      price: '1',
      stockQuantity: 0,
      tracking: 'lot_expiry',
      ...over,
    });
    return id;
  };
  const post = async (loc: string, productId: string, type: 'receipt' | 'sale_issue', quantity: number, lot?: LotInput) => {
    const line = randomUUID();
    return await db.transaction((tx) =>
      c.stockLedger.post(tx, {
        companyId,
        productId,
        locationId: loc,
        type,
        quantity: type === 'sale_issue' ? -quantity : quantity,
        documentType: 'test',
        documentId: line,
        documentLineId: line,
        actor: { type: 'job' },
        ...(lot === undefined ? {} : { lot }),
      }),
    );
  };
  const place = async () => {
    const l = await c.stockLocations.create(companyId, { code: code(), name: 'Removal test place', kind: 'warehouse' });
    ok(await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] }));
    const types = ok(await actions.binTypesAction()).data.types;
    ok(await actions.createBinLayoutAction(l.id, { patterns: ['A', '1 to 3'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }));
    ok(await actions.binGoLiveAction(l.id));
    return l.id;
  };
  const binId = async (loc: string, query: string): Promise<string> => {
    const found = ok(await actions.binsPageAction(loc, { query })).data.rows.find((r) => r.fullCode === query);
    if (found === undefined) throw new Error(`no bin ${query}`);
    return found.id;
  };
  const inBins = async (loc: string, productId: string) =>
    [
      ...(await db.execute<{ code: string | null; bin: string; on_hand: string }>(
        sql`SELECT l.code, b.full_code AS bin, sb.on_hand FROM stock_bin_balances sb JOIN stock_bins b ON b.id = sb.bin_id LEFT JOIN stock_lots l ON l.id = sb.lot_id WHERE sb.location_id = ${loc}::uuid AND sb.product_id = ${productId} AND sb.on_hand > 0 ORDER BY b.full_code, l.code`,
      )),
    ].map((r) => `${r.code ?? '-'}@${r.bin}:${String(Number(r.on_hand))}`);

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Removal Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_rm_${randomUUID().slice(0, 6)}`;
    await db.insert(schema.itemTypes).values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
    requirePermission.mockResolvedValue('user-1');
  });
  afterAll(async () => {
    for (const id of madeProducts) await db.delete(schema.products).where(inArray(schema.products.id, [id])).catch(() => undefined);
    await settleFinanceBacklog(c.finance);
  }, 120_000);
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  describe('moving a batch between bins', () => {
    it('moves the named batch and keeps it a batch', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 6, { code: 'M1', expiresOn: day(60) });
      const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'UNASSIGNED'))).find((b) => b.locationId === loc);
      const lot = (await db.select().from(schema.stockLots).where(eq(schema.stockLots.productId, p)))[0];
      ok(await actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: await binId(loc, 'A-1'), quantity: 4, lotId: lot?.id }));
      expect(await inBins(loc, p)).toEqual(['M1@A-1:4', 'M1@UNASSIGNED:2']);
    });

    it('needs the batch named when a bin holds two of them, and refuses a batch it does not hold', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 3, { code: 'T1', expiresOn: day(40) });
      await post(loc, p, 'receipt', 3, { code: 'T2', expiresOn: day(80) });
      const from = (await db.select().from(schema.stockBins).where(eq(schema.stockBins.fullCode, 'UNASSIGNED'))).find((b) => b.locationId === loc);
      const to = await binId(loc, 'A-2');
      expect(await fail(actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: to, quantity: 2 }))).toMatch(/more than one batch/i);
      expect(await fail(actions.moveBinStockAction(loc, { productId: p, fromBinId: from?.id, toBinId: to, quantity: 2, lotId: randomUUID() }))).toMatch(/holds 0/);
    });
  });

  describe('which stock goes first', () => {
    const stage = async () => {
      const loc = await place();
      const p = await product();
      // The batch that expires later arrives first.
      await post(loc, p, 'receipt', 5, { code: 'OLD', expiresOn: day(90) });
      await post(loc, p, 'receipt', 5, { code: 'FRESH', expiresOn: day(30) });
      return { loc, p };
    };

    it('takes the soonest expiry first when no rule says otherwise', async () => {
      const { loc, p } = await stage();
      await post(loc, p, 'sale_issue', 3);
      expect(await inBins(loc, p)).toEqual(['FRESH@UNASSIGNED:2', 'OLD@UNASSIGNED:5']);
    });

    it('follows a published rule, and a draft changes nothing until it is published', async () => {
      const { loc, p } = await stage();
      const rule = ok(await actions.saveRemovalRuleAction(null, { name: 'Oldest in first', method: 'fifo', conditions: { productIds: [p] } })).data;
      await post(loc, p, 'sale_issue', 1);
      expect(await inBins(loc, p)).toEqual(['FRESH@UNASSIGNED:4', 'OLD@UNASSIGNED:5']);
      ok(await actions.publishRemovalRuleAction(rule.id));
      await post(loc, p, 'sale_issue', 5);
      // First in, first out: the batch received first (OLD) leaves before the one that expires sooner.
      expect(await inBins(loc, p)).toEqual(['FRESH@UNASSIGNED:4']);
      ok(await actions.retireRemovalRuleAction(rule.id, 'Back to expiry order'));
    });

    it('refuses a rule that is not valid, and a retired rule no longer applies', async () => {
      expect(await fail(actions.saveRemovalRuleAction(null, { name: '', method: 'fifo' }))).toMatch(/name/i);
      expect(await fail(actions.saveRemovalRuleAction(null, { name: 'x', method: 'random' }))).toMatch(/goes first/i);
      const { loc, p } = await stage();
      const rule = ok(await actions.saveRemovalRuleAction(null, { name: 'Newest first', method: 'lifo', conditions: { productIds: [p] } })).data;
      ok(await actions.publishRemovalRuleAction(rule.id));
      ok(await actions.retireRemovalRuleAction(rule.id, 'Not needed'));
      await post(loc, p, 'sale_issue', 3);
      expect(await inBins(loc, p)).toEqual(['FRESH@UNASSIGNED:2', 'OLD@UNASSIGNED:5']);
    });
  });

  describe("a customer's shortest shelf life", () => {
    it('keeps batches with too little life left for them, and says so when only those could fill the order', async () => {
      const loc = await place();
      const p = await product();
      await post(loc, p, 'receipt', 5, { code: 'SHORT', manufacturedOn: day(-30), expiresOn: day(10) });
      await post(loc, p, 'receipt', 5, { code: 'LATE', manufacturedOn: day(-30), expiresOn: day(150) });
      const [customer] = await db
        .insert(schema.customers)
        .values({ companyId, number: `RM-${randomUUID().slice(0, 8)}`, name: 'Supermarket', accountType: 'cash', minShelfLifeDays: 60 })
        .returning();
      const issue = async (quantity: number, customerId: string | null) => {
        const line = randomUUID();
        return await db.transaction((tx) =>
          c.stockLedger.post(tx, { companyId, productId: p, locationId: loc, type: 'sale_issue', quantity: -quantity, documentType: 'test', documentId: line, documentLineId: line, actor: { type: 'job' }, removal: { customerId, deliveryOn: day(0) } }),
        );
      };
      // Sixty days are needed: the SHORT batch (10 days left) is skipped although it expires first.
      await issue(3, customer?.id ?? null);
      expect(await inBins(loc, p)).toEqual(['LATE@UNASSIGNED:2', 'SHORT@UNASSIGNED:5']);
      await expect(issue(4, customer?.id ?? null)).rejects.toThrow(/too little shelf life/);
      // Anyone else takes the batch that expires first.
      await issue(5, null);
      expect(await inBins(loc, p)).toEqual(['LATE@UNASSIGNED:2']);
    });
  });

  describe("a category's default bin", () => {
    it('is where a receipt goes when the product has no bin of its own, and the product default still wins', async () => {
      const loc = await place();
      const cat = `cat_rm_${randomUUID().slice(0, 6)}`;
      await db.insert(schema.categories).values({ id: cat, name: `Dry ${cat}`, slug: cat });
      const a = await product({ categoryId: cat, tracking: 'none' });
      const b = await product({ categoryId: cat, tracking: 'none' });
      const shelf = await binId(loc, 'A-3');
      ok(await actions.setCategoryBinAction(loc, { categoryId: cat, binId: shelf }));
      expect(ok(await actions.categoryBinsAction(loc)).data.lines.map((l) => l.binCode)).toEqual(['A-3']);
      await post(loc, a, 'receipt', 4);
      expect(await inBins(loc, a)).toEqual(['-@A-3:4']);
      // A product with its own default bin goes there instead.
      ok(await actions.createAssignmentAction(loc, { productId: b, binId: await binId(loc, 'A-2'), role: 'default' }));
      await post(loc, b, 'receipt', 2);
      expect(await inBins(loc, b)).toEqual(['-@A-2:2']);
      // Taking the line away sends new receipts back to the unassigned bin.
      const line = ok(await actions.categoryBinsAction(loc)).data.lines[0];
      ok(await actions.removeCategoryBinAction(line?.id));
      const d = await product({ categoryId: cat, tracking: 'none' });
      await post(loc, d, 'receipt', 1);
      expect(await inBins(loc, d)).toEqual(['-@UNASSIGNED:1']);
    });

    it('refuses a bin that is not in the location or a category that does not exist', async () => {
      const loc = await place();
      const other = await place();
      expect(await fail(actions.setCategoryBinAction(loc, { categoryId: 'nope', binId: await binId(loc, 'A-1') }))).toMatch(/category/i);
      const cat = `cat_rm_${randomUUID().slice(0, 6)}`;
      await db.insert(schema.categories).values({ id: cat, name: `Wet ${cat}`, slug: cat });
      expect(await fail(actions.setCategoryBinAction(loc, { categoryId: cat, binId: await binId(other, 'A-1') }))).toMatch(/could not be found/i);
    });
  });
});
