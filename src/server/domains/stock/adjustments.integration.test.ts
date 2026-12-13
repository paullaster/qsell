import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { has } from '@/lib/values';
import { settleFinanceBacklog } from './test-support';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as InventoryModule from '@/server/domains/inventory/service';

/**
 * Stock adjustments against a real database: stock added and lost in any unit, set to what is really there, the company's rules for who
 * must agree, the reasons, and the same document on a company that has not moved to the per-location ledger.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('stock adjustments (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let inv: typeof InventoryModule;
  let companyId: string;
  let itemTypeId: string;
  let main: string;
  let litre: string;
  let drum: string;
  const alice = { id: 'alice' };
  const bob = { id: 'bob' };
  const tag = randomUUID().slice(0, 6).toUpperCase();

  const newProduct = async (stock = 0, over: Record<string, unknown> = {}) => {
    const id = `prod_ad_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `AD-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `ADS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Adj ${id.slice(-6)}`, slug: `ad-${randomUUID()}`, itemTypeId, price: '100', costPrice: '40', taxRate: '0', stockQuantity: 0, ...over });
    if (stock > 0) await db.transaction((tx) => inv.applyStockDelta(tx, { productId: id, delta: stock, costPrice: 40, changeType: 'purchase_order_receipt', referenceId: `GRN-${randomUUID().slice(0, 6)}`, actor: 't', note: 'stock' }));
    return id;
  };
  const oil = async (litres: number) => {
    const id = await newProduct(litres, { baseUnitId: litre });
    await db.insert(schema.productUnits).values({ productId: id, unitId: drum, qtyPerBase: '200' });
    return id;
  };
  const at = async (productId: string, locationId = main) => (await db.select().from(schema.stockBalances).where(and(eq(schema.stockBalances.productId, productId), eq(schema.stockBalances.locationId, locationId))))[0]?.onHand ?? 0;
  const moves = async (productId: string) => (await db.select().from(schema.stockMovements).where(eq(schema.stockMovements.productId, productId)).orderBy(schema.stockMovements.id)).map((m) => [m.movementType, m.quantity]);
  const line = (productId: string, mode: 'in' | 'out' | 'set', quantity: number, over: Record<string, unknown> = {}) => ({ productId, mode, quantity, reasonCode: mode === 'in' ? 'FOUND' : 'DAMAGED', ...over });
  const draft = async (lines: unknown[], over: Record<string, unknown> = {}, who = alice) => (await c.stockAdjustments.save(companyId, who, { locationId: main, lines, ...over })).id;
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (error) {
      return (error as { code?: string }).code ?? (error as Error).message;
    }
  };
  const stateOf = async (id: string) => (await db.select().from(schema.stockDocuments).where(eq(schema.stockDocuments.id, id)))[0]?.state;
  const policy = (over: Record<string, unknown>) => c.stockAdjustments.savePolicy(companyId, alice, over);
  const reset = () => c.stockAdjustments.savePolicy(companyId, alice, { alwaysApprove: false, approvalGainValue: 0, approvalLossValue: 0, approverMustDiffer: true, otherUnits: true, allowSetMode: true, gainCostRule: 'item_cost', requireNote: false, allowBelowReserved: false, postWhenReady: true });

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    inv = await import('@/server/domains/inventory/service');
    companyId = (await c.companySettings.ensureSeeded()).id;
    itemTypeId = `it_ad_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    const [l] = await db.insert(schema.unitsOfMeasure).values({ code: `LT${tag}`, name: `Litre ${tag}`, kind: 'volume', decimals: 3 }).returning({ id: schema.unitsOfMeasure.id });
    litre = l?.id ?? '';
    const [d] = await db.insert(schema.unitsOfMeasure).values({ code: `DR${tag}`, name: `Drum ${tag}`, kind: 'packaging', decimals: 1 }).returning({ id: schema.unitsOfMeasure.id });
    drum = d?.id ?? '';
    main = (await c.stockLocations.ensureDefault(companyId)).id;
    await c.stockShadow.setShadow(companyId, false);
    await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
  }, 60_000);
  afterAll(async () => {
    await reset();
    await c.stockSettings.setLedgerMode(companyId, false);
    await settleFinanceBacklog(c.finance);
  }, 120_000);

  describe('stock added and lost', () => {
    it('posts stock added at once by default: a numbered document, a ledger movement and a journal line', async () => {
      const p = await newProduct(10);
      const id = await draft([line(p, 'in', 4)]);
      expect(await stateOf(id)).toBe('draft');
      expect(await at(p)).toBe(10);
      const done = await c.stockAdjustments.submit(companyId, alice, id);
      expect(done).toMatchObject({ state: 'posted', posted: true });
      expect(await at(p)).toBe(14);
      expect((await moves(p)).at(-1)).toEqual(['adjustment', 4]);
      const [doc] = await db.select().from(schema.stockDocuments).where(eq(schema.stockDocuments.id, id));
      expect(doc?.number).toMatch(/^ADJ-/);
      const journal = await db.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.productId, p), eq(schema.inventoryMovements.referenceId, doc?.number ?? '')));
      expect(journal.map((j) => [j.changeType, j.changeAmount])).toEqual([['manual_adjustment', 4]]);
    });

    it('records a loss with a write-off reason as a write-off, and any other loss as an adjustment', async () => {
      const p = await newProduct(10);
      await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 3)]));
      await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 2, { reasonCode: 'OWN_USE' })]));
      expect(await at(p)).toBe(5);
      expect((await moves(p)).slice(-2)).toEqual([['write_off', -3], ['adjustment', -2]]);
    });

    it('sets the stock to what is really there, working out the difference from the book figure at that moment', async () => {
      const p = await newProduct(10, { baseUnitId: litre });
      const id = await draft([line(p, 'set', 7.5 , { reasonCode: 'RECOUNT' })]);
      const first = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'set', 7.5, { reasonCode: 'RECOUNT' })] });
      expect(first.lines[0]).toMatchObject({ onHand: 10, delta: -2.5, after: 7.5 });
      // A sale after the draft was made is not undone: the difference follows what is there when it posts.
      await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId: p, locationId: main, type: 'sale_issue', quantity: -1, unitCost: 40, actor: { type: 'job' } }));
      await c.stockAdjustments.submit(companyId, alice, id);
      expect(await at(p)).toBe(7.5);
      expect((await moves(p)).at(-1)).toEqual(['adjustment', -1.5]);
    });

    it('refuses a figure with decimals for an item counted in whole pieces', async () => {
      const p = await newProduct(10);
      const r = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'set', 7.5, { reasonCode: 'RECOUNT' })] });
      expect(r.lines[0]?.problems.join()).toContain('whole number');
    });

    it('takes drums and litres: 2.5 drums of 200 litres is 500 litres, and a figure the unit cannot hold is refused', async () => {
      const p = await oil(1200);
      await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 2.5, { unitId: drum, reasonCode: 'LEAKAGE' })]));
      expect(await at(p)).toBe(700);
      const bad = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 0.25, { unitId: drum, reasonCode: 'LEAKAGE' })] });
      expect(bad.lines[0]?.problems.join()).toContain('decimal');
      const litres = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 12.345, { reasonCode: 'SPILLAGE' })] });
      expect(litres.lines[0]).toMatchObject({ delta: -12.345, problems: [] });
      const wrong = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(await newProduct(5), 'in', 1, { unitId: drum })] });
      expect(wrong.lines[0]?.problems.join()).toContain('not kept in that unit');
    });

    it('values stock added at the cost typed when the company allows it, and at the item’s cost otherwise', async () => {
      const p = await newProduct(0);
      await policy({ gainCostRule: 'entered_or_item' });
      try {
        const typed = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'in', 10, { unitCost: 55 })] });
        expect(typed.lines[0]).toMatchObject({ unitCost: 55, value: 550 });
        await policy({ gainCostRule: 'item_cost' });
        const usual = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'in', 10, { unitCost: 55 })] });
        expect(usual.lines[0]).toMatchObject({ unitCost: 40, value: 400 });
        await policy({ gainCostRule: 'entered' });
        expect((await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'in', 10)] })).lines[0]?.problems.join()).toContain('cost');
      } finally {
        await reset();
      }
    });
  });

  describe('what stops a document', () => {
    it('refuses a loss bigger than what is there, with nothing moved', async () => {
      const p = await newProduct(3);
      const id = await draft([line(p, 'out', 5)]);
      expect(await codeOf(c.stockAdjustments.submit(companyId, alice, id))).toBe('LINE_PROBLEM');
      expect(await at(p)).toBe(3);
      expect(await stateOf(id)).toBe('draft');
    });

    it('refuses a loss that would leave less than is promised to customers, unless the company allows it', async () => {
      const p = await newProduct(10);
      await db.update(schema.stockBalances).set({ reserved: 6 }).where(and(eq(schema.stockBalances.productId, p), eq(schema.stockBalances.locationId, main)));
      expect(await codeOf(c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 6)])))).toBe('LINE_PROBLEM');
      await policy({ allowBelowReserved: true });
      try {
        expect(await codeOf(c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 6)])))).toBe('OK');
      } finally {
        await reset();
      }
    });

    it('wants a note where the reason asks for one, a real reason that fits, and the same item once', async () => {
      const p = await newProduct(10);
      expect((await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 1, { reasonCode: 'LOST' })] })).lines[0]?.problems.join()).toContain('needs a note');
      expect((await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 1, { reasonCode: 'FOUND' })] })).lines[0]?.problems.join()).toContain('not for a loss');
      expect((await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 1, { reasonCode: 'NO_SUCH' })] })).lines[0]?.problems.join()).toContain('Choose why');
      const twice = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 1), line(p, 'out', 2)] });
      expect(twice.lines[1]?.problems.join()).toContain('another line');
      expect(await codeOf(c.stockAdjustments.submit(companyId, alice, await draft([])))).toBe('NO_LINES');
    });

    it('only moves a draft through its states, and a posted document cannot be posted, changed or cancelled again', async () => {
      const p = await newProduct(10);
      const id = await draft([line(p, 'in', 1)]);
      await c.stockAdjustments.submit(companyId, alice, id);
      expect(await codeOf(c.stockAdjustments.post(companyId, alice, id))).toBe('WRONG_STATE');
      expect(await codeOf(c.stockAdjustments.submit(companyId, alice, id))).toBe('WRONG_STATE');
      expect(await codeOf(c.stockAdjustments.save(companyId, alice, { id, locationId: main, lines: [line(p, 'in', 9)] }))).toBe('WRONG_STATE');
      expect(await codeOf(c.stockAdjustments.cancel(companyId, alice, id, 'x'))).toBe('WRONG_STATE');
      expect(await at(p)).toBe(11);
    });

    it('refuses two people overwriting one draft, and a draft that was cancelled never posts', async () => {
      const p = await newProduct(10);
      const first = await c.stockAdjustments.save(companyId, alice, { locationId: main, lines: [line(p, 'in', 1)] });
      await c.stockAdjustments.save(companyId, alice, { id: first.id, version: first.version, locationId: main, lines: [line(p, 'in', 2)] });
      expect(await codeOf(c.stockAdjustments.save(companyId, bob, { id: first.id, version: first.version, locationId: main, lines: [line(p, 'in', 3)] }))).toBe('CHANGED');
      expect(await codeOf(c.stockAdjustments.cancel(companyId, alice, first.id, ''))).toBe('REASON_NEEDED');
      await c.stockAdjustments.cancel(companyId, alice, first.id, 'Not needed');
      expect(await codeOf(c.stockAdjustments.submit(companyId, alice, first.id))).toBe('WRONG_STATE');
      expect(await at(p)).toBe(10);
    });

    it('never finds another company’s document', async () => {
      const p = await newProduct(1);
      const id = await draft([line(p, 'in', 1)]);
      expect(await codeOf(c.stockAdjustments.submit(randomUUID(), alice, id))).toBe('NOT_FOUND');
    });
  });

  describe('who must agree', () => {
    it('holds a document worth more than the limit for a second person, who cannot be the maker, and posts it when they agree', async () => {
      const p = await newProduct(20);
      await policy({ approvalLossValue: 100 });
      try {
        const id = await draft([line(p, 'out', 5)]);
        const held = await c.stockAdjustments.submit(companyId, alice, id);
        expect(held).toMatchObject({ state: 'requested', posted: false });
        expect(held.why[0]).toContain('more than 100.00');
        expect(await at(p)).toBe(20);
        expect(await codeOf(c.stockAdjustments.post(companyId, alice, id))).toBe('WRONG_STATE');
        expect(await codeOf(c.stockAdjustments.approve(companyId, alice, id))).toBe('SAME_PERSON');
        expect(await c.stockAdjustments.approve(companyId, bob, id)).toMatchObject({ state: 'posted', posted: true });
        expect(await at(p)).toBe(15);
        const other = await draft([line(p, 'out', 5)]);
        await c.stockAdjustments.submit(companyId, alice, other);
        await c.stockAdjustments.reject(companyId, bob, other, 'Check the count first');
        expect(await stateOf(other)).toBe('draft');
        expect(await at(p)).toBe(15);
      } finally {
        await reset();
      }
    });

    it('lets the maker approve when the company allows it, and waits for a post when the company posts by hand', async () => {
      const p = await newProduct(20);
      await policy({ alwaysApprove: true, approverMustDiffer: false, postWhenReady: false });
      try {
        const id = await draft([line(p, 'out', 1)]);
        expect((await c.stockAdjustments.submit(companyId, alice, id)).state).toBe('requested');
        expect(await c.stockAdjustments.approve(companyId, alice, id)).toMatchObject({ state: 'approved', posted: false });
        expect(await at(p)).toBe(20);
        await c.stockAdjustments.post(companyId, alice, id);
        expect(await at(p)).toBe(19);
      } finally {
        await reset();
      }
    });

    it('always asks for a reason marked so, however small, and leaves a loss inside its allowance alone', async () => {
      const p = await newProduct(1000);
      await policy({ approvalLossValue: 100 });
      await c.stockAdjustments.saveReason(companyId, { code: 'EVAPORATION', name: 'Evaporation', direction: 'loss', allowancePercent: 1 });
      try {
        const theft = await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 1, { reasonCode: 'THEFT', note: 'Counted short' })]));
        expect(theft.state).toBe('requested');
        expect(theft.why[0]).toContain('Theft');
        // 8 of 1000 (0.8%) is worth 320, over the limit, but it is evaporation inside its 1%: nobody needs to agree.
        const small = await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 8, { reasonCode: 'EVAPORATION' })]));
        expect(small).toMatchObject({ state: 'posted', posted: true });
        const big = await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'out', 30, { reasonCode: 'EVAPORATION' })]));
        expect(big.state).toBe('requested');
      } finally {
        await c.stockAdjustments.saveReason(companyId, { code: 'EVAPORATION', name: 'Evaporation', direction: 'loss', allowancePercent: 0 });
        await reset();
      }
    });

    it('counts stock added against its own limit', async () => {
      const p = await newProduct(0);
      await policy({ approvalGainValue: 100 });
      try {
        expect((await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'in', 2)]))).state).toBe('posted');
        expect((await c.stockAdjustments.submit(companyId, alice, await draft([line(p, 'in', 10)]))).state).toBe('requested');
      } finally {
        await reset();
      }
    });
  });

  describe('reasons and rules', () => {
    it('starts a company with a list of reasons, which it can add to, change and stop', async () => {
      const first = await c.stockAdjustments.reasons(companyId);
      expect(first.map((r) => r.code)).toEqual(expect.arrayContaining(['FOUND', 'DAMAGED', 'EVAPORATION', 'OTHER']));
      const made = await c.stockAdjustments.saveReason(companyId, { code: `TD_${tag}`, name: 'Tank dip difference', direction: 'either', requiresNote: true, allowancePercent: 0.5 });
      expect(made).toMatchObject({ code: `TD_${tag}`, requiresNote: true, allowancePercent: 0.5 });
      expect(await codeOf(c.stockAdjustments.saveReason(companyId, { code: 'bad code', name: 'x', direction: 'loss' }))).toBe('BAD_REASON');
      expect(await codeOf(c.stockAdjustments.saveReason(companyId, { code: 'GAIN_ALLOWED', name: 'x', direction: 'gain', allowancePercent: 2 }))).toBe('BAD_REASON');
      await c.stockAdjustments.saveReason(companyId, { code: `TD_${tag}`, name: 'Tank dip', direction: 'either', requiresNote: false });
      expect((await c.stockAdjustments.reasons(companyId)).find((r) => r.code === `TD_${tag}`)?.name).toBe('Tank dip');
      await c.stockAdjustments.setReasonActive(companyId, `TD_${tag}`, false);
      expect((await c.stockAdjustments.reasons(companyId)).some((r) => r.code === `TD_${tag}`)).toBe(false);
      expect((await c.stockAdjustments.reasons(companyId, { stopped: true })).some((r) => r.code === `TD_${tag}`)).toBe(true);
      const p = await newProduct(5);
      expect((await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 1, { reasonCode: `TD_${tag}` })] })).lines[0]?.problems.join()).toContain('no longer used');
    });

    it('keeps the rules, refuses a rule that is not one, and follows the switches', async () => {
      expect(await codeOf(policy({ approvalLossValue: -1 }))).toBe('BAD_POLICY');
      expect(await codeOf(policy({ gainCostRule: 'guess' }))).toBe('BAD_POLICY');
      expect(await codeOf(policy({ alwaysApprove: 'yes' }))).toBe('BAD_POLICY');
      const p = await newProduct(10);
      await policy({ allowSetMode: false, otherUnits: false, requireNote: true });
      try {
        const set = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'set', 3, { reasonCode: 'RECOUNT' })] });
        expect(set.lines[0]?.problems.join()).toContain('turned off');
        const plain = await c.stockAdjustments.preview(companyId, { locationId: main, lines: [line(p, 'out', 1)] });
        expect(plain.lines[0]?.problems.join()).toContain('needs a note');
        expect((await c.stockAdjustments.policy(companyId)).requireNote).toBe(true);
      } finally {
        await reset();
      }
    });

    it('uses the reason of the document for a line that has none', async () => {
      const p = await newProduct(5);
      const id = await draft([{ productId: p, mode: 'out', quantity: 1 }], { reasonCode: 'DAMAGED' });
      await c.stockAdjustments.submit(companyId, alice, id);
      const [l] = await db.select().from(schema.stockDocumentLines).where(eq(schema.stockDocumentLines.documentId, id));
      expect(l?.reasonCode).toBe('DAMAGED');
    });
  });

  describe('before the new ledger is the truth', () => {
    it('adjusts the item’s own total, with no location, and the same rules', async () => {
      await c.stockSettings.setLedgerMode(companyId, false);
      try {
        const p = await newProduct(10);
        const id = (await c.stockAdjustments.save(companyId, alice, { lines: [line(p, 'out', 4)] })).id;
        expect(await c.stockAdjustments.submit(companyId, alice, id)).toMatchObject({ state: 'posted' });
        const [row] = await db.select().from(schema.products).where(eq(schema.products.id, p));
        expect(row?.stockQuantity).toBe(6);
        const bad = await c.stockAdjustments.save(companyId, alice, { lines: [line(p, 'out', 40)] });
        expect(await codeOf(c.stockAdjustments.submit(companyId, alice, bad.id))).toBe('LINE_PROBLEM');
      } finally {
        await c.stockSettings.setLedgerMode(companyId, true, { requireCleanShadow: false });
      }
    });
  });

  describe('reading', () => {
    it('shows a document before and after it posts, with its history', async () => {
      const p = await newProduct(10);
      const id = await draft([line(p, 'out', 2)]);
      const before = await c.stockAdjustments.get(companyId, id);
      expect(before.preview.lines[0]).toMatchObject({ onHand: 10, delta: -2, after: 8, reasonName: 'Damaged' });
      await c.stockAdjustments.submit(companyId, alice, id);
      const after = await c.stockAdjustments.get(companyId, id);
      expect(after.document.state).toBe('posted');
      expect(after.preview.lines[0]).toMatchObject({ delta: -2, onHand: 10, after: 8 });
      const steps = (await db.select().from(schema.decisionLog).where(eq(schema.decisionLog.subjectId, id)).orderBy(schema.decisionLog.occurredAt)).map((r) => r.action);
      expect(steps).toEqual(['stock.adjustment.drafted', 'stock.adjustment.ready', 'stock.adjustment.posted']);
    });
  });
});
