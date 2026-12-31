import { booksStart } from '@/server/testing/books-start';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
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
  const account = async (kind: 'bank' | 'cash' | 'clearing' = 'bank', fee?: string, currency = 'KES') => {
    seq += 1;
    return await c.finance.bankAccounts.create(ctx(), { code: `BA${stamp}${String(seq)}`, name: `Account ${String(seq)}`, kind, currency, feeGlAccountId: fee ?? null });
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
    await c.finance.setup.applyTemplate(ctx(), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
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

  describe('unreconciled receipts', () => {
    let wasLive: string | null = null;
    beforeAll(async () => {
      // Receipts reach the books only once sales posting is live; it is put back as it was afterwards.
      wasLive = (await db.select().from(schema.financeSettings).where(eq(schema.financeSettings.companyId, companyId)))[0]?.salesGlGoLive ?? null;
      await db.update(schema.financeSettings).set({ salesGlGoLive: '2026-01-01' }).where(eq(schema.financeSettings.companyId, companyId));
    });
    afterAll(async () => {
      await db.update(schema.financeSettings).set({ salesGlGoLive: wasLive }).where(eq(schema.financeSettings.companyId, companyId));
    });
    const map = { headerRow: 1, date: 'Date', description: ['Narration'], reference: 'Ref', paidIn: 'In', withdrawn: 'Out', balance: 'Balance' };
    const dmy = (iso: string) => iso.split('-').reverse().join('/');
    const net = async (accountId: string, sourceType: string, sourceId: string) =>
      Number(((await db.execute(sql`SELECT COALESCE(SUM(e.base_debit - e.base_credit), 0)::text AS n FROM gl_entries e JOIN ledger_registers r ON r.id = e.register_id WHERE r.source_type = ${sourceType} AND r.source_id = ${sourceId} AND e.account_id = ${accountId}::uuid`)) as unknown as { n: string }[])[0]?.n ?? '0');
    const received = async (amount: string, groupAccounts: Record<string, string | null>, kind: 'bank' | 'cash' = 'bank', foreign?: { currency: string; rate: string }) => {
      const g = await group(groupAccounts);
      const bank = await account(kind, undefined, foreign?.currency ?? 'KES');
      const m = await method(bank.id, required(assets[0]));
      await c.postingGroups.assign(ctx(), { kind: 'bank_account', entityId: bank.id, groupKey: g, effectiveFrom: today() });
      seq += 1;
      const [customer] = await db.insert(schema.customers).values({ companyId, number: `UR${stamp}${String(seq)}`, name: `Payer ${String(seq)}`, accountType: 'cash', creditLimit: '0' }).returning();
      const r = await c.finance.receipts.create(ctx(), { customerId: required(customer).id, paymentMethodId: m.id, amount, paymentDate: today(), postingDate: today(), externalReference: `UR${stamp}${String(seq)}`, ...(foreign ?? {}) });
      await c.finance.receipts.post(ctx(), r.id, { allocate: 'none' });
      const [entry] = await db.select().from(schema.bankLedgerEntries).where(eq(schema.bankLedgerEntries.documentId, r.id));
      return { r, bank, entry: required(entry) };
    };
    const lineFor = async (bankAccountId: string, amount: string) => {
      await c.finance.bankStatements.import(ctx(), { bankAccountId, fileName: `s${randomUUID()}.csv`, format: 'csv', mapping: map, text: `Date,Narration,Ref,In,Out,Balance\n${dmy(today())},Deposit,X${stamp}${String(++seq)},${amount},,${amount}`, saveFormat: true });
      return required((await db.select().from(schema.bankStatementLines).where(eq(schema.bankStatementLines.bankAccountId, bankAccountId)))[0]);
    };

    it('holds a receipt in the unreconciled account, moves it to the bank account when the statement shows it, and back when the match is undone', async () => {
      const x = await received('500.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]) });
      expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe(500);
      expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(0);
      const line = await lineFor(x.bank.id, '500.00');
      await c.finance.bankStatements.matchLine(ctx(), line.id, [x.entry.id]);
      expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe(0);
      expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(500);
      await c.finance.bankStatements.unmatchLine(ctx(), line.id, { code: 'DATA_ENTRY_ERROR' });
      expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe(500);
      expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(0);
      // Matched again: moved again, once.
      await c.finance.bankStatements.matchLine(ctx(), line.id, [x.entry.id]);
      expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(500);
      const [row] = await db.select().from(schema.unreconciledReceipts).where(eq(schema.unreconciledReceipts.bankEntryId, x.entry.id));
      expect(row).toMatchObject({ state: 'cleared', cycle: 2 });
    });

    it('shows the held money on the reconciliation and takes it off when the statement shows it', async () => {
      const x = await received('320.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]) });
      expect(Number((await c.finance.bankReconciliation.preview(companyId, x.bank.id, today())).heldUnreconciled)).toBe(320);
      await c.finance.bankStatements.matchLine(ctx(), (await lineFor(x.bank.id, '320.00')).id, [x.entry.id]);
      expect(Number((await c.finance.bankReconciliation.preview(companyId, x.bank.id, today())).heldUnreconciled)).toBe(0);
    });

    it('books straight to the bank account when the group has no unreconciled account, and for cash accounts', async () => {
      const none = await received('90.00', { bankGlAccountId: required(assets[1]) });
      expect(await net(required(assets[1]), 'customer_receipt', none.r.id)).toBe(90);
      expect(await db.select().from(schema.unreconciledReceipts).where(eq(schema.unreconciledReceipts.bankEntryId, none.entry.id))).toHaveLength(0);
      const drawer = await received('60.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]) }, 'cash');
      expect(await net(required(assets[1]), 'customer_receipt', drawer.r.id)).toBe(60);
      expect(await db.select().from(schema.unreconciledReceipts).where(eq(schema.unreconciledReceipts.bankEntryId, drawer.entry.id))).toHaveLength(0);
    });

    it('a receipt reversed while it is held leaves nothing waiting, and one reversed after it cleared is taken back out of the bank account', async () => {
      const held = await received('200.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]) });
      await c.finance.receipts.reverse(ctx(), held.r.id, { code: 'DATA_ENTRY_ERROR' });
      expect(await net(required(assets[4]), 'customer_receipt', held.r.id)).toBe(0);
      expect((await db.select().from(schema.unreconciledReceipts).where(eq(schema.unreconciledReceipts.bankEntryId, held.entry.id)))[0]?.state).toBe('voided');
      const cleared = await received('150.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]) });
      await c.finance.bankStatements.matchLine(ctx(), (await lineFor(cleared.bank.id, '150.00')).id, [cleared.entry.id]);
      await c.finance.receipts.reverse(ctx(), cleared.r.id, { code: 'DATA_ENTRY_ERROR' });
      expect(await net(required(assets[1]), 'customer_receipt', cleared.r.id)).toBe(0);
      expect(await net(required(assets[4]), 'customer_receipt', cleared.r.id)).toBe(0);
    });

    describe('money in another currency', () => {
      // The rate of the day the statement shows the money; the receipts below came in 5 below it or 5 above it.
      let day = 0;
      let dollars = { currency: 'USD', rate: '0' };
      beforeAll(async () => {
        await db.insert(schema.currencies).values({ code: 'USD', name: 'US dollar', symbol: '$' }).onConflictDoNothing();
        const found = await c.finance.fx.rateOn(db, companyId, 'USD', today());
        if (found === null) await c.finance.fx.setRate(ctx(), { currency: 'USD', effectiveOn: today(), rate: '135' });
        day = Number(found ?? '135');
        dollars = { currency: 'USD', rate: String(day - 5) };
      });

      it('is held in the currency it came in, and clears at the rate it came in at when the group has no exchange differences account', async () => {
        const x = await received('100.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]) }, 'bank', dollars);
        expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe((day - 5) * 100);
        const line = await lineFor(x.bank.id, '100.00');
        await c.finance.bankStatements.matchLine(ctx(), line.id, [x.entry.id]);
        expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe(0);
        expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe((day - 5) * 100);
        await c.finance.bankStatements.unmatchLine(ctx(), line.id, { code: 'DATA_ENTRY_ERROR' });
        expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe((day - 5) * 100);
        expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(0);
      });

      it('with an exchange differences account, clears at the rate of the day and books the difference there; undoing the match gives it back', async () => {
        const gain = required(expenses[0]);
        const x = await received('100.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]), exchangeGlAccountId: gain }, 'bank', dollars);
        const line = await lineFor(x.bank.id, '100.00');
        await c.finance.bankStatements.matchLine(ctx(), line.id, [x.entry.id]);
        // 100 dollars at the day's rate reach the bank, 100 at 5 less left the held account: 500 gained.
        expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(day * 100);
        expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe(0);
        expect(await net(gain, 'customer_receipt', x.r.id)).toBe(-500);
        const [row] = await db.select().from(schema.unreconciledReceipts).where(eq(schema.unreconciledReceipts.bankEntryId, x.entry.id));
        expect(Number(row?.clearedRate)).toBe(day);
        await c.finance.bankStatements.unmatchLine(ctx(), line.id, { code: 'DATA_ENTRY_ERROR' });
        expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(0);
        expect(await net(required(assets[4]), 'customer_receipt', x.r.id)).toBe((day - 5) * 100);
        expect(await net(gain, 'customer_receipt', x.r.id)).toBe(0);
        // Matched again: the difference is booked again, once.
        await c.finance.bankStatements.matchLine(ctx(), line.id, [x.entry.id]);
        expect(await net(gain, 'customer_receipt', x.r.id)).toBe(-500);
        expect(await net(required(assets[1]), 'customer_receipt', x.r.id)).toBe(day * 100);
      });

      it('a rate lower than the one it came in at is a loss, and a receipt in the books\' own currency never has a difference', async () => {
        const loss = required(expenses[1]);
        const low = await received('100.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]), exchangeGlAccountId: loss }, 'bank', { currency: 'USD', rate: String(day + 5) });
        await c.finance.bankStatements.matchLine(ctx(), (await lineFor(low.bank.id, '100.00')).id, [low.entry.id]);
        expect(await net(required(assets[1]), 'customer_receipt', low.r.id)).toBe(day * 100);
        expect(await net(loss, 'customer_receipt', low.r.id)).toBe(500);
        const home = await received('100.00', { bankGlAccountId: required(assets[1]), unreconciledGlAccountId: required(assets[4]), exchangeGlAccountId: loss });
        await c.finance.bankStatements.matchLine(ctx(), (await lineFor(home.bank.id, '100.00')).id, [home.entry.id]);
        expect(await net(required(assets[1]), 'customer_receipt', home.r.id)).toBe(100);
        expect(await net(loss, 'customer_receipt', home.r.id)).toBe(0);
      });

      it('refuses an exchange differences account that is a heading', async () => {
        expect(await refused(c.bankGroups.create(ctx(), { code: `XH${stamp}`, name: 'Heading', exchangeGlAccountId: heading }))).toContain('heading');
      });
    });

    it('refuses an unreconciled receipts account that is a heading or not an asset', async () => {
      expect(await refused(c.bankGroups.create(ctx(), { code: `UH${stamp}`, name: 'Heading', unreconciledGlAccountId: heading }))).toContain('heading');
      expect(await refused(c.bankGroups.create(ctx(), { code: `UE${stamp}`, name: 'Expense', unreconciledGlAccountId: expenses[0] }))).toContain('not an asset');
    });
  });
});
