import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  branches,
  orders,
  salesQuoteEvents,
  salesQuotes,
  users,
  type CustomerRow,
} from '@/server/db/drizzle/schema';
import { has, usable } from '@/lib/values';

/**
 * Gives every order that was saved before orders were required to name a customer the customer it belongs to, by that customer's id.
 * Section 29 of the project rules: an email or phone is looked at only to find the person once, here, and the order then keeps the id.
 */

export type BackfillSource = 'sign_in' | 'email' | 'phone' | 'new_card' | 'walk_in';

export interface BackfillReport {
  /** Documents that had no customer when the run began. */
  found: number;
  /** How the customer of each order was found; `new_card` and `walk_in` are cards made or used because nothing else matched. */
  by: Record<BackfillSource, number>;
  /** Customer cards made from the details on orders (one per person, not per order). */
  cardsMade: number;
  /** Documents that were given a customer. Always 0 in a dry run. */
  updated: number;
  /** Documents that could not be given one, with the reason (`orderId` is the document's id). */
  failed: { orderId: string; reason: string }[];
  /** Documents still without a customer when the run ended. */
  remaining: number;
}

export interface BackfillDeps {
  db: DrizzleDb;
  customers: {
    lookupByEmail(companyId: string, email: string): Promise<CustomerRow | null>;
    lookupGuestByPhone(companyId: string, phone: string): Promise<CustomerRow | null>;
    createFromDetails(
      companyId: string,
      input: {
        name: string;
        email?: string | null;
        phone?: string | null;
        address?: {
          street?: string | null;
          city?: string | null;
          countyOrState?: string | null;
          postalCode?: string | null;
          country?: string | null;
        };
      },
    ): Promise<CustomerRow>;
  };
  walkIn(companyId: string): Promise<string>;
  /** The company that owns orders with no branch (older orders). */
  defaultCompanyId: string;
}

interface Pending {
  id: string;
  companyId: string | null;
  userId: string | null;
  name: string;
  email: string;
  phone: string;
  address: {
    street?: string;
    city?: string;
    countyOrState?: string;
    postalCode?: string;
    country?: string;
  } | null;
}

const emailOf = (value: string): string => {
  const email = value.trim().toLowerCase();
  return usable(email) && email.includes('@') ? email : '';
};

const noneFound = (): Record<BackfillSource, number> => ({
  sign_in: 0,
  email: 0,
  phone: 0,
  new_card: 0,
  walk_in: 0,
});

/** Where the documents without a customer are read from and given theirs: orders, or quotations. */
interface Source {
  next(after: string, limit: number): Promise<Pending[]>;
  give(customerId: string, ids: string[]): Promise<number>;
  left(): Promise<number>;
}

async function run(
  deps: BackfillDeps,
  options: { apply: boolean; batch?: number },
  source: Source,
): Promise<BackfillReport> {
  const batch = options.batch ?? 500;
  const report: BackfillReport = {
    found: 0,
    by: noneFound(),
    cardsMade: 0,
    updated: 0,
    failed: [],
    remaining: 0,
  };
  // One answer per person for the whole run, so a person with many documents gets one card. `made` holds the people whose card this run
  // made (or, in a dry run, would make), so their later documents read as matches.
  const state: RunState = { kept: new Map(), made: new Set() };
  let after = '';

  for (;;) {
    const rows = await source.next(after, batch);
    if (rows.length === 0) break;
    after = rows[rows.length - 1]?.id ?? after;
    report.found += rows.length;

    const given = new Map<string, string[]>();
    for (const row of rows) {
      const companyId = row.companyId ?? deps.defaultCompanyId;
      try {
        const { customerId, source: how } = await resolve(
          deps,
          options.apply,
          state,
          report,
          companyId,
          row,
        );
        report.by[how] += 1;
        if (customerId !== null) given.set(customerId, [...(given.get(customerId) ?? []), row.id]);
      } catch (error) {
        report.failed.push({
          orderId: row.id,
          reason: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
    if (options.apply)
      for (const [customerId, ids] of given) report.updated += await source.give(customerId, ids);
  }

  report.remaining = await source.left();
  return report;
}

/** Orders saved before every order had to name a customer. */
export function backfillOrderCustomers(
  deps: BackfillDeps,
  options: { apply: boolean; batch?: number },
): Promise<BackfillReport> {
  const { db } = deps;
  const owing = isNull(orders.tradeCustomerId);
  return run(deps, options, {
    next: async (after, limit) =>
      await db
        .select({
          id: orders.id,
          companyId: branches.companyId,
          userId: orders.userId,
          name: orders.customerName,
          email: orders.customerEmail,
          phone: orders.customerPhone,
          address: orders.shippingAddress,
        })
        .from(orders)
        .leftJoin(branches, eq(branches.id, orders.branchId))
        .where(and(owing, gt(orders.id, after)))
        .orderBy(asc(orders.id))
        .limit(limit),
    // An order with no customer was never sold on account, so it is recorded as a cash order: the reports read an unpaid order with a
    // customer and no account type as a sale on account.
    give: async (customerId, ids) =>
      (
        await db
          .update(orders)
          .set({
            tradeCustomerId: customerId,
            customerAccountType: sql`coalesce(${orders.customerAccountType}, 'cash')`,
          })
          .where(and(inArray(orders.id, ids), owing))
          .returning({ id: orders.id })
      ).length,
    left: async () =>
      (
        await db
          .select({ n: sql<number>`count(*)::int` })
          .from(orders)
          .where(owing)
      )[0]?.n ?? 0,
  });
}

/**
 * Quotations saved before every quotation had to name a customer. A proforma invoice may have none, so it is left alone until it is
 * converted. The quotation's own name, email and phone are not changed; each one gets a `customer_attached` entry in its history.
 */
export function backfillQuoteCustomers(
  deps: BackfillDeps,
  options: { apply: boolean; batch?: number },
): Promise<BackfillReport> {
  const { db } = deps;
  const owing = and(eq(salesQuotes.documentKind, 'quote'), isNull(salesQuotes.customerId));
  return run(deps, options, {
    next: async (after, limit) =>
      await db
        .select({
          id: sql<string>`${salesQuotes.id}::text`,
          companyId: salesQuotes.companyId,
          name: salesQuotes.customerName,
          email: sql<string>`coalesce(${salesQuotes.customerEmail}, '')`,
          phone: sql<string>`coalesce(${salesQuotes.customerPhone}, '')`,
          address: salesQuotes.billingAddress,
        })
        .from(salesQuotes)
        .where(and(owing, sql`${salesQuotes.id}::text > ${after}`))
        .orderBy(asc(sql`${salesQuotes.id}::text`))
        .limit(limit)
        .then((found) => found.map((q) => ({ ...q, userId: null }))),
    give: async (customerId, ids) => {
      const done = await db
        .update(salesQuotes)
        .set({ customerId, updatedAt: new Date() })
        .where(and(inArray(sql`${salesQuotes.id}::text`, ids), owing))
        .returning({ id: salesQuotes.id });
      if (done.length > 0) {
        await db.insert(salesQuoteEvents).values(
          done.map((q) => ({
            quoteId: q.id,
            eventType: 'customer_attached',
            actorId: null,
            details: { customerId, how: 'backfill' },
          })),
        );
      }
      return done.length;
    },
    left: async () =>
      (
        await db
          .select({ n: sql<number>`count(*)::int` })
          .from(salesQuotes)
          .where(owing)
      )[0]?.n ?? 0,
  });
}

interface RunState {
  kept: Map<string, string | null>;
  made: Set<string>;
}

async function resolve(
  deps: BackfillDeps,
  apply: boolean,
  { kept, made }: RunState,
  report: BackfillReport,
  companyId: string,
  row: Pending,
): Promise<{ customerId: string | null; source: BackfillSource }> {
  const { customers } = deps;
  const email = emailOf(row.email);
  const phone = usable(row.phone) ? row.phone.trim() : '';

  // 1. The shopper's own sign-in: the card that has the email they signed in with.
  if (has(row.userId)) {
    const [account] = await deps.db
      .select({ email: users.email })
      .from(users)
      .where(sql`${users.id}::text = ${row.userId}`)
      .limit(1);
    const signedIn = account === undefined ? '' : emailOf(account.email);
    if (signedIn !== '') {
      const key = `${companyId}|e|${signedIn}`;
      if (!kept.has(key))
        kept.set(key, (await customers.lookupByEmail(companyId, signedIn))?.id ?? null);
      const found = kept.get(key);
      if (has(found)) return { customerId: found, source: 'sign_in' };
    }
  }

  // 2. The card that has the email on the order.
  if (email !== '') {
    const key = `${companyId}|e|${email}`;
    if (!kept.has(key))
      kept.set(key, (await customers.lookupByEmail(companyId, email))?.id ?? null);
    const found = kept.get(key);
    if (has(found)) return { customerId: found, source: 'email' };
    if (made.has(key)) return { customerId: null, source: 'email' };
  } else if (phone !== '') {
    // 3. With no email, a card that has no email and this phone.
    const key = `${companyId}|p|${phone}`;
    if (!kept.has(key))
      kept.set(key, (await customers.lookupGuestByPhone(companyId, phone))?.id ?? null);
    const found = kept.get(key);
    if (has(found)) return { customerId: found, source: 'phone' };
    if (made.has(key)) return { customerId: null, source: 'phone' };
  }

  // 4. Nothing matched: a cash customer made once from the details on the order.
  const fallbackName = email === '' ? phone : (email.split('@')[0] ?? '');
  const name = usable(row.name) ? row.name.trim() : fallbackName;
  if (name === '') {
    // 5. No details at all: the order is the walk-in customer's.
    return { customerId: apply ? await deps.walkIn(companyId) : null, source: 'walk_in' };
  }
  const key = email !== '' ? `${companyId}|e|${email}` : `${companyId}|p|${phone}`;
  const address = row.address ?? {};
  const details = {
    name,
    email: email === '' ? null : email,
    phone: phone === '' ? null : phone,
    address,
  };
  if (!apply) {
    report.cardsMade += 1;
    made.add(key);
    return { customerId: null, source: 'new_card' };
  }
  let card: CustomerRow;
  try {
    card = await customers.createFromDetails(companyId, details);
  } catch {
    // An email the card form refuses is left off rather than losing the person.
    card = await customers.createFromDetails(companyId, { ...details, email: null });
  }
  report.cardsMade += 1;
  kept.set(key, card.id);
  made.add(key);
  return { customerId: card.id, source: 'new_card' };
}
