import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { addDays } from '@/server/domains/finance/domain/periods';
import { required } from '@/lib/values';

/**
 * Posting groups for bank and cash accounts and payment methods (database): the group's accounts replace the ones on the records, a method follows its
 * bank account's group unless it has its own, a clearing account uses the cheques-in-clearing account, a record cannot be given another account by hand
 * while its group decides, changes are dated and kept, and a bad account is refused.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

const refused = async (p: Promise<unknown>): Promise<string | null> => ((await p.then(() => null, (e: unknown) => e)) as { message?: string } | null)?.message ?? null;

describe.skipIf(url === undefined || url === '')('bank posting groups (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let companyId: string;
  let provider: string;
  let assets: string[] = [];
  let expenses: string[] = [];
  let heading: string;
  const actor = { type: 'user' as const, id: 'bg-test' };
  const stamp = randomUUID().slice(0, 5).toUpperCase();
  let seq = 0;
  const ctx = () => ({ companyId, actor, origin: { surface: 'test', action: 'bank_groups' } });
  const today = () => businessDate();

  const group = async (accounts: Record<string, string | null>) => {
    seq += 1;
    return (await c.bankGroups.create(ctx(), { code: `BG${stamp}${String(seq)}`, name: `Group ${String(seq)}`, ...accounts })).id;
  };
  const account = async (kind: 'bank' | 'cash' | 'clearing' = 'bank', fee?: string) => {
    seq += 1;
    return await c.finance.bankAccounts.create(ctx(), { code: `BA${stamp}${String(seq)}`, name: `Account ${String(seq)}`, kind, currency: 'KES', feeGlAccountId: fee ?? null });
  };
  const method = async (bankAccountId: string, glAccountId: string) => {
    seq += 1;
    return await c.finance.paymentMethods.create(ctx(), { code: `PM${stamp}${String(seq)}`, name: `Method ${String(seq)}`, kind: 'bank_transfer', balancingBankAccountId: bankAccountId, providerId: provider, glAccountId, usableFor: ['customer_receipt'], refundDestination: 'none' });
  };
  const glOf = async (id: string) => (await db.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.id, id)))[0]?.glAccountId;
  const feeOf = async (id: string) => (await db.select().from(schema.bankAccounts).where(eq(schema.bankAccounts.id, id)))[0]?.feeGlAccountId;

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.finance.setup.applyTemplate(ctx(), 'kenya', { fiscalYearStart: '2026-01-01' }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    await c.reasonCodes.ensureSystemReasons(companyId);
    const chart = await c.finance.setup.listAccounts(companyId);
    assets = chart.filter((a) => a.category === 'assets' && a.type === 'posting').slice(0, 6).map((a) => a.id);
    expenses = chart.filter((a) => a.category === 'expense' && a.type === 'posting').slice(0, 3).map((a) => a.id);
    heading = required(chart.find((a) => a.type !== 'posting')).id;
    provider = required((await c.finance.paymentMethods.providerChoices(companyId)).find((p) => p.isSystem)).id;
  }, 120_000);

  it('makes a default group with no accounts, so nothing changes for anyone until a group is given accounts', async () => {
    const groups = await c.bankGroups.list(companyId);
    const def = groups.find((g) => g.isDefault);
    expect(def).toMatchObject({ code: 'DEFAULT', bankGlAccountId: null, feeGlAccountId: null });
    const bank = await account();
    const m = await method(bank.id, required(assets[0]));
    expect(await glOf(m.id)).toBe(assets[0]);
  });

  it('puts a payment method in a group, and the group account replaces the method own account', async () => {
    const g = await group({ bankGlAccountId: required(assets[1]) });
    const bank = await account();
    const m = await method(bank.id, required(assets[0]));
    expect(await c.postingGroups.assign(ctx(), { kind: 'payment_method', entityId: m.id, groupKey: g, effectiveFrom: today() })).toEqual({ appliedNow: true });
    expect(await glOf(m.id)).toBe(assets[1]);
    expect((await c.postingGroups.currentOf(companyId, 'payment_method', m.id))?.key).toBe(g);
    // Back to the default group: the account stays where the group put it; the record's own choice is not remembered.
    await c.postingGroups.assign(ctx(), { kind: 'payment_method', entityId: m.id, groupKey: null, effectiveFrom: addDays(today(), 1) });
    expect(await glOf(m.id)).toBe(assets[1]);
  });

  it('a method with no group follows its bank account, and its own group wins over the bank account', async () => {
    const forBank = await group({ bankGlAccountId: required(assets[2]) });
    const forMethod = await group({ bankGlAccountId: required(assets[3]) });
    const bank = await account();
    const follower = await method(bank.id, required(assets[0]));
    const own = await method(bank.id, required(assets[0]));
    await c.postingGroups.assign(ctx(), { kind: 'payment_method', entityId: own.id, groupKey: forMethod, effectiveFrom: today() });
    await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: forBank, effectiveFrom: today() });
    expect(await glOf(follower.id)).toBe(assets[2]);
    expect(await glOf(own.id)).toBe(assets[3]);
    // A new method on that bank account takes the bank account's group at once.
    const later = await method(bank.id, required(assets[0]));
    expect(await glOf(later.id)).toBe(assets[2]);
  });

  it('a method paying into a clearing account uses the cheques-in-clearing account', async () => {
    const g = await group({ bankGlAccountId: required(assets[1]), clearingGlAccountId: required(assets[4]) });
    const clearing = await account('clearing');
    const m = await method(clearing.id, required(assets[0]));
    await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: clearing.id, groupKey: g, effectiveFrom: today() });
    expect(await glOf(m.id)).toBe(assets[4]);
  });

  it('the group charges account replaces the bank account one', async () => {
    const g = await group({ feeGlAccountId: required(expenses[1]) });
    const bank = await account('bank', required(expenses[0]));
    await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: g, effectiveFrom: today() });
    expect(await feeOf(bank.id)).toBe(expenses[1]);
  });

  it('refuses an account given by hand while the group decides it', async () => {
    const g = await group({ bankGlAccountId: required(assets[1]), feeGlAccountId: required(expenses[1]) });
    const bank = await account('bank', required(expenses[0]));
    const m = await method(bank.id, required(assets[0]));
    await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: g, effectiveFrom: today() });
    expect(await refused(c.finance.bankAccounts.update(ctx(), bank.id, { feeGlAccountId: required(expenses[2]) }))).toContain('comes from the posting group');
    expect(await refused(c.finance.paymentMethods.update(ctx(), m.id, { glAccountId: required(assets[5]) }))).toContain('takes its account from the posting group');
    expect(await glOf(m.id)).toBe(assets[1]);
    // Saving the form with the account it already shows is not a change.
    await c.finance.paymentMethods.update(ctx(), m.id, { glAccountId: required(assets[1]), name: 'Renamed method' });
  });

  it('changes the accounts of a group from a date: at once today, kept and planned for later', async () => {
    const g = await group({ bankGlAccountId: required(assets[1]) });
    const bank = await account();
    const m = await method(bank.id, required(assets[0]));
    await c.postingGroups.assign(ctx(), { kind: 'payment_method', entityId: m.id, groupKey: g, effectiveFrom: today() });
    expect(await c.bankGroups.changeAccounts(ctx(), { groupId: g, effectiveFrom: today(), bankGlAccountId: assets[2] })).toEqual({ appliedNow: true });
    expect(await glOf(m.id)).toBe(assets[2]);
    expect(await c.bankGroups.changeAccounts(ctx(), { groupId: g, effectiveFrom: addDays(today(), 5), bankGlAccountId: assets[3] })).toEqual({ appliedNow: false });
    expect(await glOf(m.id)).toBe(assets[2]);
    expect((await c.bankGroups.list(companyId)).find((x) => x.id === g)?.planned).toHaveLength(1);
    expect(await refused(c.bankGroups.changeAccounts(ctx(), { groupId: g, effectiveFrom: addDays(today(), 5), bankGlAccountId: assets[4] }))).toContain('already planned');
    expect(await refused(c.bankGroups.changeAccounts(ctx(), { groupId: g, effectiveFrom: addDays(today(), -1), bankGlAccountId: assets[4] }))).toContain('in the past');
    // A change that reached its date is carried out, once: written as one planned earlier would be on its day.
    const due = await group({ bankGlAccountId: required(assets[1]) });
    const dueMethod = await method((await account()).id, required(assets[0]));
    await c.postingGroups.assign(ctx(), { kind: 'payment_method', entityId: dueMethod.id, groupKey: due, effectiveFrom: today() });
    await db.insert(schema.bankPostingGroupChanges).values({ companyId, groupId: due, effectiveFrom: today(), bankGlAccountId: assets[5], appliedAt: null, createdBy: 'bg-test' });
    expect(await c.bankGroups.applyDue(companyId)).toBeGreaterThanOrEqual(1);
    expect(await glOf(dueMethod.id)).toBe(assets[5]);
    expect(await c.bankGroups.applyDue(companyId)).toBe(0);
    const same = await group({ bankGlAccountId: required(assets[1]) });
    expect(await refused(c.bankGroups.changeAccounts(ctx(), { groupId: same, effectiveFrom: today(), bankGlAccountId: assets[1] }))).toContain('already has these accounts');
  });

  it('refuses a change that was made to be edited or removed, and accounts that are not fit', async () => {
    const g = await group({ bankGlAccountId: required(assets[1]) });
    await c.bankGroups.changeAccounts(ctx(), { groupId: g, effectiveFrom: addDays(today(), 2), bankGlAccountId: assets[2] });
    const [kept] = await db.select().from(schema.bankPostingGroupChanges).where(eq(schema.bankPostingGroupChanges.groupId, g));
    const failure = async (p: PromiseLike<unknown>) => {
      try {
        await p;
        return 'OK';
      } catch (e) {
        return ((e as { cause?: Error }).cause ?? (e as Error)).message;
      }
    };
    expect(await failure(db.delete(schema.bankPostingGroupChanges).where(eq(schema.bankPostingGroupChanges.id, required(kept).id)))).toContain('are kept');
    expect(await failure(db.update(schema.bankPostingGroupChanges).set({ bankGlAccountId: assets[3] }).where(eq(schema.bankPostingGroupChanges.id, required(kept).id)))).toContain('cannot be edited');
    expect(await refused(c.bankGroups.create(ctx(), { code: `HD${stamp}`, name: 'Heading', bankGlAccountId: heading }))).toContain('heading');
    expect(await refused(c.bankGroups.create(ctx(), { code: `EX${stamp}`, name: 'Expense as cash', bankGlAccountId: expenses[0] }))).toContain('not an asset');
    expect(await refused(c.bankGroups.create(ctx(), { code: `NF${stamp}`, name: 'Not found', bankGlAccountId: randomUUID() }))).toContain('could not be found');
    expect(await refused(c.bankGroups.create(ctx(), { code: 'bad code!', name: 'x' }))).toContain('short code');
    const first = (await c.bankGroups.list(companyId)).find((x) => x.id === g);
    expect(await refused(c.bankGroups.create(ctx(), { code: required(first).code, name: 'Same code' }))).toContain('already a group');
  });

  it('puts a bank account in a group when no money is held back, and refuses a group that is not this company or a bad date', async () => {
    const g = await group({});
    const bank = await account();
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: randomUUID(), effectiveFrom: today() }))).toContain('could not be found');
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: g, effectiveFrom: addDays(today(), -1) }))).toContain('in the past');
    expect(await refused(c.postingGroups.assign(ctx(), { kind: 'payment_method', entityId: randomUUID(), groupKey: g, effectiveFrom: today() }))).toContain('could not be found');
    expect(await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: g, effectiveFrom: today() })).toEqual({ appliedNow: true });
  });

  it('a cash count writes a difference to the group differences account, with none chosen on the form', async () => {
    const g = await group({ varianceGlAccountId: required(expenses[1]) });
    const till = await account('cash');
    await method(till.id, required(assets[0]));
    await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: till.id, groupKey: g, effectiveFrom: today() });
    const counted = await c.finance.cashCounts.post(ctx(), { bankAccountId: till.id, countDate: today(), total: '125.00', note: 'Counted at close' });
    expect(counted).toBeTruthy();
    const [saved] = await db.select().from(schema.cashCounts).where(eq(schema.cashCounts.bankAccountId, till.id));
    expect(saved?.varianceGlAccountId).toBe(expenses[1]);
    // An account in the default group still has to be told where a difference goes.
    const plain = await account('cash');
    await method(plain.id, required(assets[0]));
    expect(await refused(c.finance.cashCounts.post(ctx(), { bankAccountId: plain.id, countDate: today(), total: '10.00', note: 'Counted' }))).not.toBeNull();
  });
});
