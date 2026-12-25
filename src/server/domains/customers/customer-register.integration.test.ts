import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import { BULK_MAX, CUSTOMER_SORTS, EMPTY_CUSTOMER_FILTER, type CustomerFilter, type CustomerSort } from '@/lib/customer-register';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import { DecisionLog } from '@/server/kernel/decision-log/service';
import { buildCustomerFile } from './customer-export';
import { customerTotals, exportCustomers, listCustomers, runCustomerBulk } from './customer-register';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;
const ZONE = 'Africa/Nairobi';
/** A company with this many customers: a year of growth for a busy business. */
const BIG = 12_000;

describe.skipIf(!has(url))('the customer list (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let decisions: DecisionLog;
  let companyId: string;
  let otherCompanyId: string;
  let profileId: string;
  let groupId: string;
  let otherGroupId: string;
  let walkIn: string;
  const me = randomUUID();
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const f = (over: Partial<CustomerFilter> = {}): CustomerFilter => ({ ...EMPTY_CUSTOMER_FILTER, ...over });

  const company = async (name: string) => {
    const [row] = await db.insert(schema.companySettings).values({ legalName: name, tradingName: name, email: `${name}@cust.test`, phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' }).returning();
    return required(row).id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    decisions = new DecisionLog(db);
    companyId = await company(`CustList${tag}`);
    otherCompanyId = await company(`CustOther${tag}`);
    const [profile] = await db.insert(schema.customerProfiles).values({ companyId, code: `P${tag}`, name: 'Retail credit', accountType: 'credit', creditLimit: '30000', paymentTermDays: 30 } as never).returning();
    profileId = required(profile).id;
    const [group] = await db.insert(schema.customerGroups).values({ companyId, code: `G${tag}`, name: 'Wholesale', createdBy: 'test' } as never).returning();
    groupId = required(group).id;
    const [other] = await db.insert(schema.customerGroups).values({ companyId: otherCompanyId, code: `H${tag}`, name: 'Elsewhere', createdBy: 'test' } as never).returning();
    otherGroupId = required(other).id;

    // BIG customers in one statement: every tenth owes money, every fiftieth owes more than the limit, every hundredth is blocked,
    // every hundred-and-fiftieth is inactive, a third are cash. Created a minute apart so the order by time is real.
    await db.execute(sql`
      INSERT INTO customers (company_id, number, name, email, phone, buyer_kra_pin, account_type, credit_limit, balance, blocked, is_active, profile_id, created_at)
      SELECT ${companyId}::uuid, 'C' || lpad(n::text, 8, '0'), 'Customer ' || lpad(n::text, 5, '0') || CASE WHEN n % 7 = 0 THEN ' Mwangi' ELSE '' END,
             'c' || n || '@mail.test', '07' || lpad(n::text, 8, '0'), CASE WHEN n % 13 = 0 THEN 'A' || lpad(n::text, 9, '0') || 'Z' END,
             CASE WHEN n % 3 = 0 THEN 'cash' ELSE 'credit' END,
             CASE WHEN n % 3 = 0 THEN 0 ELSE 10000 END,
             CASE WHEN n % 50 = 0 AND n % 3 <> 0 THEN 15000 WHEN n % 10 = 0 AND n % 3 <> 0 THEN 2500 ELSE 0 END,
             CASE WHEN n % 100 = 0 THEN 'ship' ELSE 'none' END, n % 150 <> 0,
             CASE WHEN n % 11 = 0 THEN ${profileId}::uuid END,
             timestamptz '2026-01-01 00:00:00+03' + (n || ' minutes')::interval
        FROM generate_series(1, ${BIG}) n`);
    // The ledger behind every stored balance, one open invoice each.
    await db.execute(sql`
      INSERT INTO customer_ledger_entries (company_id, customer_id, document_type, document_no, amount, remaining_amount)
      SELECT company_id, id, 'invoice', 'INV-' || number, balance, balance FROM customers WHERE company_id = ${companyId}::uuid AND balance > 0`);
    await db.execute(sql`INSERT INTO customer_group_members (group_id, customer_id) SELECT ${groupId}::uuid, id FROM customers WHERE company_id = ${companyId}::uuid AND number IN ('C00000001', 'C00000002', 'C00000003')`);
    // The walk-in customer, and a customer of another company that must never show.
    const [w] = await db.insert(schema.customers).values({ companyId, number: `W${tag}`, name: 'Walk-in', accountType: 'cash', isWalkIn: true } as never).returning();
    walkIn = required(w).id;
    await db.insert(schema.customers).values({ companyId: otherCompanyId, number: `O${tag}`, name: 'Customer 00001 Mwangi Elsewhere', accountType: 'credit', balance: '99999' } as never);
  }, 120_000);

  const total = BIG + 1;

  it('pages through the whole list in every sort, each customer once, none missed', async () => {
    for (const sort of Object.keys(CUSTOMER_SORTS) as CustomerSort[]) {
      const seen = new Set<string>();
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page = await listCustomers(db, companyId, f({ sort }), ZONE, cursor, 1000);
        for (const r of page.rows) {
          expect(seen.has(r.id), `${sort}: ${r.number} came twice`).toBe(false);
          seen.add(r.id);
        }
        cursor = page.next;
        pages += 1;
      } while (cursor !== null && pages < 40);
      expect(seen.size, sort).toBe(total);
    }
  });

  it('shows what the customer card shows: an unapplied receipt makes the balance negative, as on the card', async () => {
    const mine = await company(`Overpaid${tag}`);
    const [c] = await db.insert(schema.customers).values({ companyId: mine, number: `N${tag}`, name: 'Overpaid Customer', accountType: 'credit', creditLimit: '5000' } as never).returning();
    await db.execute(sql`
      INSERT INTO customer_ledger_entries (company_id, customer_id, document_type, document_no, amount, remaining_amount)
      VALUES (${mine}::uuid, ${c?.id}::uuid, 'receipt', ${`RCT-${tag}`}, -1200, -1200), (${mine}::uuid, ${c?.id}::uuid, 'invoice', ${`INV-N${tag}`}, 200, 200)`);
    const found = await listCustomers(db, mine, f(), ZONE, null, 5);
    expect(found.rows.map((r) => [r.number, r.balance, r.overLimit])).toEqual([[`N${tag}`, -1000, false]]);
  });

  it('puts the newest first by default and the biggest debt first when asked', async () => {
    const newest = await listCustomers(db, companyId, f(), ZONE, null, 5);
    expect(newest.rows[0]?.number).toBe(`W${tag}`);
    const times = newest.rows.map((r) => r.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    const owing = await listCustomers(db, companyId, f({ sort: 'owing' }), ZONE, null, 5);
    expect(owing.rows.map((r) => r.balance)).toEqual([...owing.rows.map((r) => r.balance)].sort((a, b) => b - a));
    expect(owing.rows[0]?.balance).toBe(15000);
  });

  it('never shows or counts another company’s customers', async () => {
    const all = await listCustomers(db, companyId, f({ query: 'Elsewhere' }), ZONE, null, 50);
    expect(all.rows).toEqual([]);
    expect((await customerTotals(db, companyId, f(), ZONE)).count).toBe(total);
    expect((await customerTotals(db, otherCompanyId, f(), ZONE)).count).toBe(1);
  });

  it('finds a customer by part of a name, number, phone, email or tax PIN, and treats % and _ as plain characters', async () => {
    expect((await listCustomers(db, companyId, f({ query: 'Mwangi' }), ZONE, null, 5000)).rows.length).toBe(Math.floor(BIG / 7));
    expect((await listCustomers(db, companyId, f({ query: 'C00000042' }), ZONE, null, 10)).rows.map((r) => r.number)).toEqual(['C00000042']);
    expect((await listCustomers(db, companyId, f({ query: '0700000077' }), ZONE, null, 10)).rows.map((r) => r.number)).toEqual(['C00000077']);
    expect((await listCustomers(db, companyId, f({ query: 'c4242@mail' }), ZONE, null, 10)).rows.map((r) => r.number)).toEqual(['C00004242']);
    expect((await listCustomers(db, companyId, f({ query: 'A000000026Z' }), ZONE, null, 10)).rows.map((r) => r.number)).toEqual(['C00000026']);
    expect((await listCustomers(db, companyId, f({ query: '%' }), ZONE, null, 10)).rows).toEqual([]);
    expect((await listCustomers(db, companyId, f({ query: 'Customer_00001' }), ZONE, null, 10)).rows).toEqual([]);
  });

  it('narrows by account, block, status, debt, limit, profile, group and the company’s day', async () => {
    const count = async (over: Partial<CustomerFilter>) => (await customerTotals(db, companyId, f(over), ZONE)).count;
    expect(await count({ accountType: 'cash' })).toBe(BIG / 3 + 1);
    expect(await count({ blocked: 'any' })).toBe(BIG / 100);
    expect(await count({ blocked: 'ship' })).toBe(BIG / 100);
    expect(await count({ blocked: 'invoice' })).toBe(0);
    expect(await count({ blocked: 'none' })).toBe(total - BIG / 100);
    expect(await count({ status: 'inactive' })).toBe(BIG / 150);
    expect(await count({ status: 'active' })).toBe(total - BIG / 150);
    expect(await count({ owing: true })).toBe(Number((await db.execute(sql`SELECT count(*) AS n FROM customers WHERE company_id = ${companyId}::uuid AND balance > 0`))[0]?.n));
    expect(await count({ overLimit: true })).toBe(Number((await db.execute(sql`SELECT count(*) AS n FROM customers WHERE company_id = ${companyId}::uuid AND account_type = 'credit' AND balance > credit_limit`))[0]?.n));
    expect(await count({ profileId })).toBe(Math.floor(BIG / 11));
    expect(await count({ groupId })).toBe(3);
    // Customer 1 was made at 00:01 on 1 January in the company's day; the day's first minute belongs to it, and the day before holds nothing.
    expect(await count({ createdFrom: '2026-01-01', createdTo: '2026-01-01' })).toBe(1439);
    expect(await count({ createdTo: '2025-12-31' })).toBe(0);
  });

  it('works the figures out over everything matched, not the page', async () => {
    const t = await customerTotals(db, companyId, f(), ZONE);
    expect(t.count).toBe(total);
    expect(t.credit + t.cash).toBe(total);
    const [check] = await db.execute<{ owed: string; n: number }>(sql`SELECT sum(balance) FILTER (WHERE balance > 0)::text AS owed, (count(*) FILTER (WHERE balance > 0))::int AS n FROM customers WHERE company_id = ${companyId}::uuid`);
    expect(t.owed).toBe(Number(check?.owed));
    expect(t.owingCount).toBe(check?.n);
    expect(t.blocked).toBe(BIG / 100);
    expect(t.inactive).toBe(BIG / 150);
  });

  it('answers a page and the figures quickly with 12,000 customers', async () => {
    const t0 = Date.now();
    await listCustomers(db, companyId, f({ sort: 'name' }), ZONE, null);
    await listCustomers(db, companyId, f({ query: 'Mwangi', sort: 'owing' }), ZONE, null);
    await customerTotals(db, companyId, f({ accountType: 'credit' }), ZONE);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('holds a file to what the list shows and builds one for all 12,001', async () => {
    const rows = await exportCustomers(db, companyId, f({ sort: 'number' }), ZONE);
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(total);
    const csv = await buildCustomerFile(required(rows), 'csv', { company: 'Test', filter: f(), names: {}, now: new Date(), timeZone: ZONE, printedAt: 'now' });
    expect(csv.content.toString('utf8').split(/\r?\n/).filter((l) => l.startsWith('C0')).length).toBe(BIG);
  }, 60_000);

  describe('steps on several customers', () => {
    const idsOf = async (numbers: string[]) => (await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.companyId, companyId), inArray(schema.customers.number, numbers)))).map((r) => r.id);
    const stateOf = async (id: string) => required((await db.select({ blocked: schema.customers.blocked, isActive: schema.customers.isActive }).from(schema.customers).where(eq(schema.customers.id, id)))[0]);

    it('blocks and unblocks, and records each step once', async () => {
      const ids = await idsOf(['C00000101', 'C00000102']);
      const done = await runCustomerBulk(db, decisions, companyId, me, { step: 'block', ids, block: 'invoice' });
      expect(done.every((r) => r.ok)).toBe(true);
      expect((await stateOf(required(ids[0]))).blocked).toBe('invoice');
      await runCustomerBulk(db, decisions, companyId, me, { step: 'unblock', ids });
      expect((await stateOf(required(ids[1]))).blocked).toBe('none');
      const logged = await db.select().from(schema.decisionLog).where(and(eq(schema.decisionLog.companyId, companyId), sql`${schema.decisionLog.action} LIKE 'customers.bulk_%'`));
      expect(logged.map((l) => l.action).sort()).toEqual(['customers.bulk_block', 'customers.bulk_unblock']);
      expect(logged.every((l) => l.actorId === me)).toBe(true);
    });

    it('makes customers inactive and active again', async () => {
      const ids = await idsOf(['C00000103']);
      await runCustomerBulk(db, decisions, companyId, me, { step: 'deactivate', ids });
      expect((await stateOf(required(ids[0]))).isActive).toBe(false);
      await runCustomerBulk(db, decisions, companyId, me, { step: 'activate', ids });
      expect((await stateOf(required(ids[0]))).isActive).toBe(true);
    });

    it('leaves the walk-in customer as it is when asked to block or deactivate it, and says why', async () => {
      const done = await runCustomerBulk(db, decisions, companyId, me, { step: 'block', ids: [walkIn], block: 'all' });
      expect(done[0]).toMatchObject({ ok: false });
      expect(done[0]?.error).toMatch(/walk-in/i);
      expect((await runCustomerBulk(db, decisions, companyId, me, { step: 'deactivate', ids: [walkIn] }))[0]?.ok).toBe(false);
      expect(await stateOf(walkIn)).toEqual({ blocked: 'none', isActive: true });
    });

    it('never touches a customer of another company: it is reported as not found', async () => {
      const [stranger] = await db.select({ id: schema.customers.id }).from(schema.customers).where(eq(schema.customers.companyId, otherCompanyId));
      const done = await runCustomerBulk(db, decisions, companyId, me, { step: 'block', ids: [required(stranger).id], block: 'all' });
      expect(done[0]).toMatchObject({ ok: false, error: 'That customer no longer exists.' });
      expect((await stateOf(required(stranger).id)).blocked).toBe('none');
    });

    it('adds to a group of the company, once, and refuses a group of another company', async () => {
      const ids = await idsOf(['C00000104', 'C00000105']);
      await runCustomerBulk(db, decisions, companyId, me, { step: 'add_to_group', ids, groupId });
      await runCustomerBulk(db, decisions, companyId, me, { step: 'add_to_group', ids, groupId });
      const members = await db.select().from(schema.customerGroupMembers).where(and(eq(schema.customerGroupMembers.groupId, groupId), inArray(schema.customerGroupMembers.customerId, ids)));
      expect(members).toHaveLength(2);
      await expect(runCustomerBulk(db, decisions, companyId, me, { step: 'add_to_group', ids, groupId: otherGroupId })).rejects.toThrow(/Choose a customer group/);
    });

    it('refuses an empty choice, a block with no kind, and more than it takes at once', async () => {
      await expect(runCustomerBulk(db, decisions, companyId, me, { step: 'unblock', ids: [] })).rejects.toThrow(/at least one/);
      await expect(runCustomerBulk(db, decisions, companyId, me, { step: 'block', ids: [walkIn], block: 'nothing' })).rejects.toThrow(/what the block stops/);
      const many = Array.from({ length: BULK_MAX + 1 }, () => randomUUID());
      await expect(runCustomerBulk(db, decisions, companyId, me, { step: 'unblock', ids: many })).rejects.toThrow(/at most/);
    });
  });
});
