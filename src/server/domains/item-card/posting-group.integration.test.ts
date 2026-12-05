import { randomUUID } from 'node:crypto';
import { describe, expect, it, beforeAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import { refundKit } from '@/server/domains/finance/refund-test-kit';
import { ItemPostingGroupService } from './posting-group';

/**
 * The posting group of an item against a real database: who it may be given to, what is refused (a group with accounts missing, a
 * group of another company, a change while stock sits in the books under the old group), and that every change is in the decision log.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
describe.skipIf(!has(process.env.TEST_DATABASE_URL))('item posting group (database)', () => {
  const k = refundKit('IPG');
  const run = randomUUID().slice(0, 6);
  let service: ItemPostingGroupService;
  const fullCode = `FULL${run}`.toUpperCase();
  let full: string;
  let partial: string;
  let business: string;
  let itemTypeId: string;

  const newProduct = async () => {
    const id = `prod_ipg_${randomUUID()}`;
    await k.db.insert(k.schema.products).values({ id, sku: `IPG-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `IPGS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Group item ${id.slice(-6)}`, slug: `ipg-${randomUUID()}`, itemTypeId, price: '10', costPrice: '5', stockQuantity: 0 });
    return id;
  };
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (error) {
      return (error as Error).message;
    }
  };

  beforeAll(async () => {
    service = new ItemPostingGroupService(k.db, k.c.decisionLog, k.fin.postingSetup, k.fin.engine);
    itemTypeId = `it_ipg_${run}`;
    await k.db.insert(k.schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    business = required((await k.fin.postingSetup.overview(k.companyId)).business.find((b) => b.code === 'DOMESTIC')).id;
    for (const [code, accounts] of [
      [`FULL${run}`.toUpperCase(), { sales: k.acct['4400'], sales_returns: k.acct['4300'], cogs: k.acct['4200'], inventory: k.acct['6100'], inventory_adjustment: k.acct['4100'], inventory_clearing: k.acct['6200'] }],
      [`PART${run}`.toUpperCase(), { sales: k.acct['4400'] }],
    ] as const) {
      await k.fin.postingSetup.addGroup(k.ctx, 'product', code, code);
      const group = required((await k.fin.postingSetup.overview(k.companyId)).product.find((g) => g.code === code));
      await k.fin.postingSetup.saveGeneral(k.ctx, { businessGroupId: business, productGroupId: group.id, effectiveFrom: '2000-01-01', accounts });
      if (code.startsWith('FULL')) full = group.id;
      else partial = group.id;
    }
  });

  it('starts with the company\'s default group, gives the item a group, and takes it back', async () => {
    const p = await newProduct();
    const first = await service.view(k.companyId, p);
    expect(first.group).toBeNull();
    expect(first.defaultCode).toBe('GOODS');
    expect((await service.set(k.companyId, p, full, 'u1')).group).toMatchObject({ id: full, code: `FULL${run}`.toUpperCase() });
    const [row] = await k.db.select().from(k.schema.products).where(eq(k.schema.products.id, p));
    expect(row?.productPostingGroupId).toBe(full);
    expect((await service.set(k.companyId, p, null, 'u1')).group).toBeNull();
    const log = await k.db.select().from(k.schema.decisionLog).where(eq(k.schema.decisionLog.subjectId, p));
    expect(log.filter((l) => l.action === 'item.posting_group_changed')).toHaveLength(2);
  });

  it('records nothing when the group is already the one asked for', async () => {
    const p = await newProduct();
    await service.set(k.companyId, p, full, 'u1');
    await service.set(k.companyId, p, full, 'u1');
    const log = await k.db.select().from(k.schema.decisionLog).where(eq(k.schema.decisionLog.subjectId, p));
    expect(log.filter((l) => l.action === 'item.posting_group_changed')).toHaveLength(1);
  });

  it('refuses a group that lacks accounts, naming what is missing, and keeps the item as it was', async () => {
    const p = await newProduct();
    const message = await refusal(service.set(k.companyId, p, partial, 'u1'));
    expect(message).toContain(`PART${run}`.toUpperCase());
    expect(message).toMatch(/sales returns/);
    expect(message).toMatch(/stock received, not invoiced/);
    expect((await service.view(k.companyId, p)).group).toBeNull();
  });

  it('refuses a group that does not exist, one that is not an id, and an item that does not exist', async () => {
    const p = await newProduct();
    expect(await refusal(service.set(k.companyId, p, randomUUID(), 'u1'))).toMatch(/could not be found/);
    expect(await refusal(service.set(k.companyId, p, "x'; DROP TABLE products;--", 'u1'))).toMatch(/could not be found/);
    expect(await refusal(service.set(k.companyId, 'prod_nobody', full, 'u1'))).toMatch(/could not be found/);
    // A group of another company is not a group of this one.
    const [other] = await k.db.insert(k.schema.companySettings).values({ legalName: 'Other', tradingName: 'Other', email: 'o@b.c', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P2' }).returning();
    const [theirs] = await k.db.insert(k.schema.productPostingGroups).values({ companyId: required(other).id, code: `T${run}`.toUpperCase(), name: 'Theirs' }).returning();
    expect(await refusal(service.set(k.companyId, p, required(theirs).id, 'u1'))).toMatch(/could not be found/);
  });

  it('moves the item\'s stock between the stock accounts when the group changes, and holds the change while the books are behind the shelves', async () => {
    const p = await newProduct();
    await k.db.update(k.schema.products).set({ stockQuantity: 4, costPrice: '5.00' }).where(eq(k.schema.products.id, p));
    await k.db.update(k.schema.financeSettings).set({ inventoryGlGoLive: '2000-01-01' }).where(eq(k.schema.financeSettings.companyId, k.companyId));
    const no = new Map(Object.entries(k.acct).map(([n, id]) => [id, n]));
    const linesOf = async (note: string) => {
      const [register] = await k.db.select().from(k.schema.ledgerRegisters).where(eq(k.schema.ledgerRegisters.description, note));
      return (await k.db.select().from(k.schema.glEntries).where(eq(k.schema.glEntries.registerId, required(register).id))).map((l) => [no.get(l.accountId), Number(l.debit), Number(l.credit)]).sort();
    };
    try {
      expect((await service.view(k.companyId, p)).stockValueCents).toBe(2000);
      // 4 at 5.00 is 20.00, out of the default group's stock account and into the group's.
      const moved = await service.set(k.companyId, p, full, 'u1');
      expect(moved.group?.id).toBe(full);
      expect(await linesOf(`Stock of GOODS moved to ${fullCode}: ${p}`)).toEqual([['1310', 0, 20], ['6100', 20, 0]]);
      // And back: the other way round.
      await service.set(k.companyId, p, null, 'u1');
      expect(await linesOf(`Stock of ${fullCode} moved to GOODS: ${p}`)).toEqual([['1310', 20, 0], ['6100', 0, 20]]);
      const log = await k.db.select().from(k.schema.decisionLog).where(eq(k.schema.decisionLog.subjectId, p));
      expect(log.filter((l) => l.action === 'item.posting_group_changed')).toHaveLength(2);

      // A change to the item's stock that has not reached the books yet holds the change.
      await k.db.insert(k.schema.inventoryMovements).values({ id: `mv_${randomUUID()}`, productId: p, productName: 'x', changeAmount: 1, previousStock: 4, newStock: 5, changeType: 'purchase_order_receipt', referenceId: 'IPG' });
      await k.db.update(k.schema.products).set({ stockQuantity: 5 }).where(eq(k.schema.products.id, p));
      expect((await service.view(k.companyId, p)).lockedBecause).toMatch(/not reached the books/);
      expect(await refusal(service.set(k.companyId, p, full, 'u1'))).toMatch(/not reached the books/);
      await k.db.update(k.schema.financeInventoryEvents).set({ status: 'posted' }).where(eq(k.schema.financeInventoryEvents.productId, p));
      expect((await service.set(k.companyId, p, full, 'u1')).group?.id).toBe(full);
    } finally {
      await k.db.update(k.schema.financeSettings).set({ inventoryGlGoLive: null }).where(eq(k.schema.financeSettings.companyId, k.companyId));
    }
  });
});
