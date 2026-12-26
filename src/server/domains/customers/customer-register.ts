import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { customerGroupMembers, customerGroups, customerLedgerEntries, customerProfiles, customers } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { BULK_MAX, CUSTOMER_EXPORT_MAX, isOverLimit, type CustomerBulkStep, type CustomerFilter, type CustomerSort } from '@/lib/customer-register';

const PAGE = 30;

/**
 * What a typed search looks through: name, number, email, phone and tax PIN as one text. It is written exactly as the index
 * `customers_search_trgm_idx` is, so one index answers the search however many customers there are.
 */
const customerSearchText = sql`(coalesce(${customers.name}, '') || ' ' || coalesce(${customers.number}, '') || ' ' || coalesce(${customers.email}, '') || ' ' || coalesce(${customers.phone}, '') || ' ' || coalesce(${customers.buyerKraPin}, ''))`;
export { CUSTOMER_EXPORT_MAX };

/** One customer in the list: what is shown and nothing the list does not need. */
export interface CustomerListRow {
  id: string;
  number: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  buyerKraPin: string | null;
  profile: string | null;
  accountType: string;
  blocked: string;
  isActive: boolean;
  isWalkIn: boolean;
  transmitInvoicesToKra: boolean;
  balance: number;
  creditLimit: number;
  paymentTermDays: number;
  createdAt: string;
  overLimit: boolean;
}

/** How each sort reads the table: what it orders by, which way, and the type its cursor value is turned back into. The id breaks every tie. */
const SORTS: Record<CustomerSort, { expr: SQL; dir: 'asc' | 'desc'; cast: string }> = {
  newest: { expr: sql`${customers.createdAt}`, dir: 'desc', cast: 'timestamptz' },
  oldest: { expr: sql`${customers.createdAt}`, dir: 'asc', cast: 'timestamptz' },
  name: { expr: sql`lower(${customers.name})`, dir: 'asc', cast: 'text' },
  name_desc: { expr: sql`lower(${customers.name})`, dir: 'desc', cast: 'text' },
  owing: { expr: sql`${customers.balance}`, dir: 'desc', cast: 'numeric' },
  limit: { expr: sql`${customers.creditLimit}`, dir: 'desc', cast: 'numeric' },
  number: { expr: sql`${customers.number}`, dir: 'asc', cast: 'text' },
};

/** The conditions a request asks for, each tied to the company. `zone` is the business time zone, so a day means the company's day. */
function conditions(companyId: string, f: CustomerFilter, zone: string): SQL[] {
  const c: SQL[] = [eq(customers.companyId, companyId)];
  if (f.query !== '') c.push(sql`${customerSearchText} ILIKE ${`%${escapeLike(f.query)}%`}`);
  if (f.accountType !== '') c.push(eq(customers.accountType, f.accountType));
  if (f.blocked === 'none') c.push(eq(customers.blocked, 'none'));
  else if (f.blocked === 'any') c.push(sql`${customers.blocked} <> 'none'`);
  else if (f.blocked !== '') c.push(eq(customers.blocked, f.blocked));
  if (f.status === 'active') c.push(eq(customers.isActive, true));
  if (f.status === 'inactive') c.push(eq(customers.isActive, false));
  if (f.profileId !== '') c.push(eq(customers.profileId, f.profileId));
  if (f.groupId !== '') c.push(sql`EXISTS (SELECT 1 FROM ${customerGroupMembers} m WHERE m.customer_id = ${customers.id} AND m.group_id = ${f.groupId}::uuid)`);
  // A day is the company's day: from its first moment to the first moment of the next, so the index on the time is used.
  if (f.createdFrom !== '') c.push(sql`${customers.createdAt} >= (${f.createdFrom}::date::timestamp AT TIME ZONE ${zone})`);
  if (f.createdTo !== '') c.push(sql`${customers.createdAt} < ((${f.createdTo}::date + 1)::timestamp AT TIME ZONE ${zone})`);
  if (f.owing) c.push(sql`${customers.balance} > 0`);
  if (f.overLimit) c.push(sql`${customers.accountType} = 'credit' AND ${customers.balance} > ${customers.creditLimit}`);
  return c;
}

async function rowsOf(db: DrizzleDb, where: SQL[], sort: CustomerSort, limit: number, after: { k: string; id: string } | null): Promise<{ rows: CustomerListRow[]; next: string | null }> {
  const s = SORTS[sort];
  const keyset = after === null ? [] : [sql`(${s.expr}, ${customers.id}) ${s.dir === 'desc' ? sql`<` : sql`>`} (${after.k}::${sql.raw(s.cast)}, ${after.id}::uuid)`];
  const order = s.dir === 'desc' ? sql`${s.expr} DESC, ${customers.id} DESC` : sql`${s.expr} ASC, ${customers.id} ASC`;
  const found = await db
    .select({
      c: customers,
      profile: customerProfiles.name,
      key: sql<string>`(${s.expr})::text`,
    })
    .from(customers)
    .leftJoin(customerProfiles, eq(customerProfiles.id, customers.profileId))
    .where(and(...where, ...keyset))
    .orderBy(order)
    .limit(limit + 1);
  const page = found.slice(0, limit);
  const last = page.at(-1);
  // The figure on the customer card: open invoices less unapplied receipts and credits, so a customer who has overpaid shows
  // a negative balance here too. Read for the page's customers only.
  const ids = page.map(({ c }) => c.id);
  const open =
    ids.length === 0
      ? []
      : await db
          .select({ id: customerLedgerEntries.customerId, total: sql<string>`sum(${customerLedgerEntries.remainingAmount})` })
          .from(customerLedgerEntries)
          .where(and(inArray(customerLedgerEntries.customerId, ids), sql`${customerLedgerEntries.remainingAmount} <> 0`))
          .groupBy(customerLedgerEntries.customerId);
  const ledgerBalance = new Map(open.map((o) => [o.id, Number(o.total)]));
  return {
    rows: page.map(({ c, profile }) => ({
      id: c.id,
      number: c.number,
      name: c.name,
      email: c.email,
      phone: c.phone,
      city: c.city,
      buyerKraPin: c.buyerKraPin,
      profile,
      accountType: c.accountType,
      blocked: c.blocked,
      isActive: c.isActive,
      isWalkIn: c.isWalkIn,
      transmitInvoicesToKra: c.transmitInvoicesToKra,
      balance: ledgerBalance.get(c.id) ?? 0,
      creditLimit: Number(c.creditLimit),
      paymentTermDays: c.paymentTermDays,
      createdAt: c.createdAt.toISOString(),
      overLimit: isOverLimit(c.accountType, ledgerBalance.get(c.id) ?? 0, Number(c.creditLimit)),
    })),
    next: found.length > limit && last !== undefined ? encodeCursor({ k: last.key, id: last.c.id }) : null,
  };
}

/** One page of the list. `cursor` is what the previous page returned; a cursor that is not ours starts from the top. */
export async function listCustomers(db: DrizzleDb, companyId: string, f: CustomerFilter, zone: string, cursor: string | null, pageSize = PAGE) {
  const after = cursor === null || cursor === '' ? null : decodeCursor(cursor);
  return await rowsOf(db, conditions(companyId, f, zone), f.sort, pageSize, after);
}

/** Everything the request matches, for a file. Null when it is more than a file may hold (the person narrows the list first). */
export async function exportCustomers(db: DrizzleDb, companyId: string, f: CustomerFilter, zone: string): Promise<CustomerListRow[] | null> {
  const { rows, next } = await rowsOf(db, conditions(companyId, f, zone), f.sort, CUSTOMER_EXPORT_MAX, null);
  return next === null ? rows : null;
}

export interface CustomerTotals {
  count: number;
  credit: number;
  cash: number;
  /** How many owe something now, and how much in all. */
  owingCount: number;
  owed: number;
  overLimit: number;
  blocked: number;
  inactive: number;
}

/** The figures over everything the request matches, not only the page on screen. One pass over the matching customers. */
export async function customerTotals(db: DrizzleDb, companyId: string, f: CustomerFilter, zone: string): Promise<CustomerTotals> {
  const [r] = await db
    .select({
      count: sql<number>`count(*)::int`,
      credit: sql<number>`(count(*) FILTER (WHERE ${customers.accountType} = 'credit'))::int`,
      cash: sql<number>`(count(*) FILTER (WHERE ${customers.accountType} <> 'credit'))::int`,
      owingCount: sql<number>`(count(*) FILTER (WHERE ${customers.balance} > 0))::int`,
      owed: sql<string>`coalesce(sum(${customers.balance}) FILTER (WHERE ${customers.balance} > 0), 0)`,
      overLimit: sql<number>`(count(*) FILTER (WHERE ${customers.accountType} = 'credit' AND ${customers.balance} > ${customers.creditLimit}))::int`,
      blocked: sql<number>`(count(*) FILTER (WHERE ${customers.blocked} <> 'none'))::int`,
      inactive: sql<number>`(count(*) FILTER (WHERE NOT ${customers.isActive}))::int`,
    })
    .from(customers)
    .where(and(...conditions(companyId, f, zone)));
  return {
    count: r?.count ?? 0,
    credit: r?.credit ?? 0,
    cash: r?.cash ?? 0,
    owingCount: r?.owingCount ?? 0,
    owed: Number(r?.owed ?? 0),
    overLimit: r?.overLimit ?? 0,
    blocked: r?.blocked ?? 0,
    inactive: r?.inactive ?? 0,
  };
}

// ── Steps on several customers ───────────────────────────────────────────────────────────────

export interface BulkResult {
  id: string;
  name: string;
  ok: boolean;
  error?: string;
}

export interface BulkInput {
  step: CustomerBulkStep;
  ids: readonly string[];
  /** What a block stops (`ship`, `invoice`, `all`), for the block step. */
  block?: string;
  /** The customer group, for the add-to-group step. */
  groupId?: string;
}

/** What each step writes on the customers it reaches. */
function changeOf(input: BulkInput): { blocked: string } | { isActive: boolean } {
  if (input.step === 'block') return { blocked: input.block ?? 'all' };
  if (input.step === 'unblock') return { blocked: 'none' };
  return { isActive: input.step === 'activate' };
}

const WALK_IN = 'The walk-in customer is used by every counter sale, so it is left as it is.';

/**
 * One step on the customers ticked on the list. Every id is looked up in this company (an id from anywhere else is reported as not found, never
 * touched), what cannot take the step is named with its reason, and the rest are changed in one statement and recorded once.
 */
export async function runCustomerBulk(db: DrizzleDb, decisions: DecisionLog, companyId: string, actorId: string, input: BulkInput): Promise<BulkResult[]> {
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) throw new Error('Choose at least one customer.');
  if (ids.length > BULK_MAX) throw new Error(`Take at most ${String(BULK_MAX)} customers at a time.`);
  if (input.step === 'block' && !['ship', 'invoice', 'all'].includes(input.block ?? '')) throw new Error('Choose what the block stops.');

  const found = await db
    .select({ id: customers.id, name: customers.name, isWalkIn: customers.isWalkIn })
    .from(customers)
    .where(and(eq(customers.companyId, companyId), inArray(customers.id, ids)));
  const byId = new Map(found.map((c) => [c.id, c]));

  const results: BulkResult[] = [];
  const doIds: string[] = [];
  for (const id of ids) {
    const c = byId.get(id);
    if (c === undefined) results.push({ id, name: '', ok: false, error: 'That customer no longer exists.' });
    else if (c.isWalkIn && (input.step === 'block' || input.step === 'deactivate')) results.push({ id, name: c.name, ok: false, error: WALK_IN });
    else doIds.push(id);
  }

  if (doIds.length > 0) {
    await db.transaction(async (tx) => {
      const scope = and(eq(customers.companyId, companyId), inArray(customers.id, doIds));
      if (input.step === 'add_to_group') {
        const [group] = await tx.select({ id: customerGroups.id }).from(customerGroups).where(and(eq(customerGroups.companyId, companyId), eq(customerGroups.id, input.groupId ?? '00000000-0000-0000-0000-000000000000')));
        if (group === undefined) throw new Error('Choose a customer group.');
        await tx.insert(customerGroupMembers).values(doIds.map((customerId) => ({ groupId: group.id, customerId, addedBy: actorId }))).onConflictDoNothing();
      } else {
        await tx.update(customers).set({ ...changeOf(input), updatedAt: new Date() }).where(scope);
      }
      await decisions.record(
        {
          companyId,
          actor: { type: 'user', id: actorId },
          subject: { type: 'customer', id: doIds[0] ?? '' },
          action: `customers.bulk_${input.step}`,
          outcome: { count: doIds.length, ...(input.block === undefined ? {} : { block: input.block }), ...(input.groupId === undefined ? {} : { groupId: input.groupId }), sample: doIds.slice(0, 20) },
        },
        tx,
      );
    });
    for (const id of doIds) results.push({ id, name: byId.get(id)?.name ?? '', ok: true });
  }
  return results;
}
