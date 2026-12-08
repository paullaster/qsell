import { and, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { creditNoteLines, orderItems, productPostingGroups, products } from '@/server/db/drizzle/schema';
import { weightsByGroup, type GroupWeight } from './domain/item-groups';
import type { GeneralPurpose } from './domain/setup';
import type { PostingSetupService } from './posting-setup-service';
import type { Tx } from './engine';

type Reader = DrizzleDb | Tx;

/**
 * The product posting group each item was given on its card, as the group's code. An item with no group of its own is not in the
 * answer: its postings use the company's default group, exactly as before items could have one. One query for any number of items.
 */
export async function groupCodesOf(w: Reader, companyId: string, productIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const rows = await w
    .select({ id: products.id, code: productPostingGroups.code })
    .from(products)
    .innerJoin(productPostingGroups, eq(productPostingGroups.id, products.productPostingGroupId))
    .where(and(inArray(products.id, ids), eq(productPostingGroups.companyId, companyId)));
  return new Map(rows.map((r) => [r.id, r.code]));
}

/** The codes of the groups any item uses, so setup checks cover every group that will actually be posted to. */
export async function groupCodesInUse(w: Reader, companyId: string): Promise<string[]> {
  const rows = await w
    .selectDistinct({ code: productPostingGroups.code })
    .from(products)
    .innerJoin(productPostingGroups, eq(productPostingGroups.id, products.productPostingGroupId))
    .where(and(isNotNull(products.productPostingGroupId), eq(productPostingGroups.companyId, companyId)));
  return rows.map((r) => r.code).sort();
}

/**
 * A line's value without its tax, as the item's own tax rate gives it: a price that includes tax is divided by one plus the rate. An
 * item with no rate of its own, or sold at a price without tax, counts at its value as it stands. Income is shared by this, so goods
 * taxed at 16% and goods taxed at 0% share it by what they earned, not by what they were priced at.
 */
const netOf = (amount: SQL): SQL =>
  sql`(CASE WHEN COALESCE(${products.isTaxInclusive}, true) AND ${products.taxRate} IS NOT NULL THEN ${amount} / (1 + ${products.taxRate} / 100) ELSE ${amount} END)`;

/**
 * What each posting group earned on an order, by the net value of its lines, so the sale's income (or a credit note's returns) can be
 * shared out the same way. A group of null means the company's default group. An order whose items have no group of their own comes
 * back as one default entry, so nothing changes for a company that does not use item groups.
 */
export async function orderGroupWeights(w: Reader, companyId: string, orderId: string): Promise<GroupWeight[]> {
  const rows = await w
    .select({ code: productPostingGroups.code, value: sql<string>`COALESCE(SUM(${netOf(sql`${orderItems.totalPrice}`)}), 0)::text` })
    .from(orderItems)
    .leftJoin(products, eq(products.id, orderItems.productId))
    .leftJoin(productPostingGroups, and(eq(productPostingGroups.id, products.productPostingGroupId), eq(productPostingGroups.companyId, companyId)))
    .where(eq(orderItems.orderId, orderId))
    .groupBy(productPostingGroups.code);
  const weights = rows.map((r) => ({ group: r.code, weight: Number(r.value) }));
  return weights.length === 0 ? [{ group: null, weight: 1 }] : weights;
}

/**
 * The account of one kind (sales, sales returns) for each group in the weights, or undefined when every item is in the default group,
 * which is the case for a company that sets no item groups: the caller then uses the one account it always used.
 */
export async function accountsByGroup(
  setup: PostingSetupService,
  companyId: string,
  settings: { defaultBusinessGroup: string; defaultProductGroup: string },
  weights: readonly GroupWeight[],
  purpose: GeneralPurpose,
  date: string,
): Promise<{ accountId: string; weight: number }[] | undefined> {
  if (weights.every((x) => x.group === null)) return undefined;
  const parts: { accountId: string; weight: number }[] = [];
  for (const g of weightsByGroup(weights)) {
    const resolved = await setup.resolveGeneral(companyId, settings.defaultBusinessGroup, g.group ?? settings.defaultProductGroup, purpose, date);
    parts.push({ accountId: resolved.accountId, weight: g.weight });
  }
  return parts;
}

/**
 * What each posting group is owed back on a credit note, by the value of the lines credited, so the returns are debited to the groups
 * of the goods that came back, not of everything on the order. Lines that are not items (delivery) count as the default group.
 */
export async function creditNoteGroupWeights(w: Reader, companyId: string, creditNoteId: string): Promise<GroupWeight[]> {
  const rows = await w
    .select({ code: productPostingGroups.code, value: sql<string>`COALESCE(SUM(${netOf(sql`${creditNoteLines.amount}`)}), 0)::text` })
    .from(creditNoteLines)
    .leftJoin(products, eq(products.id, creditNoteLines.productId))
    .leftJoin(productPostingGroups, and(eq(productPostingGroups.id, products.productPostingGroupId), eq(productPostingGroups.companyId, companyId)))
    .where(eq(creditNoteLines.creditNoteId, creditNoteId))
    .groupBy(productPostingGroups.code);
  const weights = rows.map((r) => ({ group: r.code, weight: Number(r.value) }));
  return weights.length === 0 ? [{ group: null, weight: 1 }] : weights;
}
