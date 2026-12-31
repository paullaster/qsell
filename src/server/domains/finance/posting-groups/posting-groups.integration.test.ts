import { booksStart } from '@/server/testing/books-start';
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { addDays } from '@/server/domains/finance/domain/periods';
import { emptyVendorCreation } from '@/lib/vendor-forms';

/**
 * Posting groups with dates (database): a customer, vendor, item or staff member is put in a group from today or a later date; the group postings
 * read changes then; nothing is changed in the past; money open under the old group holds the change; and what was made is kept.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

const refused = async (p: Promise<unknown>): Promise<string | null> => ((await p.then(() => null, (e: unknown) => e)) as { message?: string } | null)?.message ?? null;

describe.skipIf(url === undefined || url === '')('posting groups (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let companyId: string;
  let itemTypeId: string;
  const actor = { type: 'user' as const, id: 'pg-test' };
  const stamp = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;
  const ctx = () => ({ companyId, actor, origin: { surface: 'test', action: 'posting_groups' } });
  const today = () => businessDate();

  const customer = async () => {
    const [row] = await db.insert(schema.customers).values({ companyId, number: `PG${stamp}${String(++seq)}`, name: `Group customer ${String(seq)}`, accountType: 'cash' } as never).returning();
    if (row === undefined) throw new Error('no customer');
    return row;
  };
  const person = async () => {
    const [row] = await db.insert(schema.users).values({ email: `pg-${randomUUID().slice(0, 8)}@pg.test`, passwordHash: 'x', name: `Group person ${String(++seq)}`, role: 'manager' }).returning();
    if (row === undefined) throw new Error('no user');
    return row;
  };
  const item = async () => {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id, sku: `PG-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `PGS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: `Group item ${String(++seq)}`, slug: `pg-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 0 });
    return id;
  };
  const customerGroup = async (code: string) => {
    await db.insert(schema.customerPostingGroups).values({ companyId, code, name: `Customers ${code}` } as never).onConflictDoNothing();
    return code;
  };
  const row = async (kind: schemaModule.PostingGroupKind, entityId: string) => await db.select().from(schema.postingGroupAssignments).where(and(eq(schema.postingGroupAssignments.kind, kind), eq(schema.postingGroupAssignments.entityId, entityId)));

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.finance.setup.applyTemplate(ctx(), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    await c.reasonCodes.ensureSystemReasons(companyId);
    itemTypeId = `it_pg_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' }).onConflictDoNothing();
  }, 120_000);

  it('puts a customer in a group from today, and back in the default group', async () => {
    const who = await customer();
    const code = await customerGroup(`WHOLE${stamp}`);
    expect(await c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: today() })).toEqual({ appliedNow: true });
    expect((await db.select().from(schema.customers).where(eq(schema.customers.id, who.id)))[0]?.postingGroupCode).toBe(code);
    expect((await c.postingGroups.currentOf(companyId, 'customer', who.id))?.key).toBe(code);
    expect((await c.postingGroups.groups(companyId, 'customer')).find((g) => g.key === code)?.members).toBeGreaterThanOrEqual(1);

    await c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: null, effectiveFrom: addDays(today(), 1) });
    // Planned, not yet carried out: the group postings read is still the first one.
    expect((await db.select().from(schema.customers).where(eq(schema.customers.id, who.id)))[0]?.postingGroupCode).toBe(code);
    const history = await c.postingGroups.recent(companyId, 'customer', who.id);
    expect(history.map((h) => h.applied)).toEqual([false, true]);
    expect(history[0]).toMatchObject({ groupName: 'The default group', effectiveFrom: addDays(today(), 1) });
  });

  it('refuses a date in the past, the same date twice, no change, a group that is not there, and a bad kind or date', async () => {
    const who = await customer();
    const code = await customerGroup(`PAST${stamp}`);
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: addDays(today(), -1) }))).toContain('in the past');
    await c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: addDays(today(), 3) });
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: null, effectiveFrom: addDays(today(), 3) }))).toContain('already planned');
    await c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: today() });
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: today() }))).toContain('already planned');
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: 'NOPE', effectiveFrom: addDays(today(), 9) }))).toContain('could not be found');
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'planet', entityId: who.id, groupKey: code, effectiveFrom: today() }))).toContain('what the group is for');
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: 'tomorrow' }))).toContain('date');
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: 'not-an-id', groupKey: code, effectiveFrom: today() }))).toContain('who this is for');
    const other = await customer();
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: other.id, groupKey: null, effectiveFrom: today() }))).toContain('already in that group');
  });

  it('holds the change while money is open under the old group', async () => {
    const who = await customer();
    const code = await customerGroup(`HOLD${stamp}`);
    await c.finance.customerLedger.addEntry(db, { companyId, customerId: who.id, documentType: 'invoice', documentNo: `PG-INV-${randomUUID().slice(0, 6)}`, amountCents: 50_000, currency: 'KES', postingDate: today(), dueDate: new Date(`${today()}T00:00:00Z`) });
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: today() }))).toContain('money open');
    expect((await db.select().from(schema.customers).where(eq(schema.customers.id, who.id)))[0]?.postingGroupCode).toBeNull();
  });

  it('carries out a change that has reached its date, and leaves one held for open money waiting', async () => {
    const free = await customer();
    const held = await customer();
    const code = await customerGroup(`DUE${stamp}`);
    await c.finance.customerLedger.addEntry(db, { companyId, customerId: held.id, documentType: 'invoice', documentNo: `PG-INV-${randomUUID().slice(0, 6)}`, amountCents: 10_000, currency: 'KES', postingDate: today(), dueDate: new Date(`${today()}T00:00:00Z`) });
    // These reached their date: written as a change planned earlier would be once its day came.
    for (const who of [free, held]) await db.insert(schema.postingGroupAssignments).values({ companyId, kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: today(), appliedAt: null, createdBy: 'pg-test' });
    expect(await c.postingGroups.applyDue(companyId)).toBeGreaterThanOrEqual(1);
    expect((await db.select().from(schema.customers).where(eq(schema.customers.id, free.id)))[0]?.postingGroupCode).toBe(code);
    expect((await db.select().from(schema.customers).where(eq(schema.customers.id, held.id)))[0]?.postingGroupCode).toBeNull();
    expect((await row('customer', free.id))[0]?.appliedAt).not.toBeNull();
    const waiting = (await c.postingGroups.recent(companyId, 'customer', held.id))[0];
    expect(waiting).toMatchObject({ applied: false, waiting: expect.stringContaining('money open') as string });
    // Running it again changes nothing.
    expect(await c.postingGroups.applyDue(companyId)).toBe(0);
  });

  it('moves a vendor, an item and a staff member, and makes a staff group', async () => {
    const made = await c.vendors.createByStaff(ctx(), { ...emptyVendorCreation(), legalName: `PG vendor ${stamp}`, email: `pgv.${stamp}@example.test` }, true);
    const vendorId = typeof made === 'string' ? made : (made as { id: string }).id;
    const [second] = await db.insert(schema.vendorPostingGroups).values({ companyId, code: `ALT${stamp}`, name: `Other vendors ${stamp}` } as never).returning();
    await c.postingGroups.assign(ctx(), { kind: 'vendor', entityId: vendorId, groupKey: second?.id, effectiveFrom: today() });
    expect((await db.select().from(schema.vendors).where(eq(schema.vendors.id, vendorId)))[0]?.postingGroupId).toBe(second?.id);
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'vendor', entityId: vendorId, groupKey: null, effectiveFrom: today() }))).toContain('always has a posting group');

    const productId = await item();
    const [group] = await db.insert(schema.productPostingGroups).values({ companyId, code: `ITM${stamp}`, name: `Items ${stamp}` } as never).returning();
    // The item's own rule stands: a group without its accounts cannot take an item, and nothing is recorded.
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'item', entityId: productId, groupKey: group?.id, effectiveFrom: today() }))).toContain('has no account yet');
    expect((await db.select().from(schema.products).where(eq(schema.products.id, productId)))[0]?.productPostingGroupId).toBeNull();
    expect(await row('item', productId)).toHaveLength(0);

    const who = await person();
    const staffGroup = await c.staffDebtors.createGroup(ctx(), { code: `FIELD${stamp}`.slice(0, 20), name: `Field staff ${stamp}`, debtorsAccountId: null });
    await c.postingGroups.assign(ctx(), { kind: 'staff', entityId: who.id, groupKey: staffGroup.id, effectiveFrom: today() });
    expect((await c.staffDebtors.groupOf(companyId, who.id)).id).toBe(staffGroup.id);
    expect(await refused(c.staffDebtors.createGroup(ctx(), { code: `FIELD${stamp}`.slice(0, 20), name: 'Again', debtorsAccountId: null }))).toContain('already a staff group');
    expect(await refused(c.staffDebtors.createGroup(ctx(), { code: 'bad code!', name: 'Nope', debtorsAccountId: null }))).toContain('code');
    const [open] = await db.select({ id: schema.glAccounts.id }).from(schema.glAccounts).where(and(eq(schema.glAccounts.companyId, companyId), eq(schema.glAccounts.postingSource, 'manual'))).limit(1);
    if (open !== undefined) expect(await refused(c.staffDebtors.createGroup(ctx(), { code: `OPEN${stamp}`.slice(0, 20), name: 'Open account', debtorsAccountId: open.id }))).toContain('closed to manual posting');
  });

  it('keeps every change as it was made', async () => {
    const who = await customer();
    const code = await customerGroup(`KEEP${stamp}`);
    await c.postingGroups.assign(ctx(), { kind: 'customer', entityId: who.id, groupKey: code, effectiveFrom: addDays(today(), 2) });
    const [kept] = await row('customer', who.id);
    await expect(db.update(schema.postingGroupAssignments).set({ groupKey: null }).where(eq(schema.postingGroupAssignments.id, kept?.id ?? ''))).rejects.toThrow();
    await expect(db.update(schema.postingGroupAssignments).set({ effectiveFrom: today() }).where(eq(schema.postingGroupAssignments.id, kept?.id ?? ''))).rejects.toThrow();
    await expect(db.delete(schema.postingGroupAssignments).where(eq(schema.postingGroupAssignments.id, kept?.id ?? ''))).rejects.toThrow();
    // Only the moment it was carried out can be filled in, once.
    await db.update(schema.postingGroupAssignments).set({ appliedAt: new Date() }).where(eq(schema.postingGroupAssignments.id, kept?.id ?? ''));
    await expect(db.update(schema.postingGroupAssignments).set({ appliedAt: null }).where(eq(schema.postingGroupAssignments.id, kept?.id ?? ''))).rejects.toThrow();
  });
});
