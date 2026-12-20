import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { paymentMethods, vendorPaymentVouchers, vendors } from '@/server/db/drizzle/schema';
import { escapeLike } from '@/server/domains/lookups/request';
import { statusesOfView, type VoucherFilter } from '@/lib/vendor-payment';

/** The most rows one downloaded file holds; a longer list is narrowed first, never cut quietly. */
export const VOUCHER_EXPORT_MAX = 20_000;

/** What a filter asks for, tied to the company. The view is left out when a count of every view is wanted. */
export function voucherConditions(companyId: string, f: VoucherFilter, withView = true): SQL[] {
  const c: (SQL | undefined)[] = [eq(vendorPaymentVouchers.companyId, companyId)];
  if (f.search !== '') {
    const like = `%${escapeLike(f.search)}%`;
    c.push(sql`(${vendorPaymentVouchers.number} ILIKE ${like} OR ${vendors.legalName} ILIKE ${like} OR ${vendors.tradingName} ILIKE ${like} OR ${vendorPaymentVouchers.payeeName} ILIKE ${like})`);
  }
  if (f.kind !== '') c.push(eq(vendorPaymentVouchers.kind, f.kind));
  if (f.from !== '') c.push(gte(vendorPaymentVouchers.createdAt, sql`${f.from}::date`));
  if (f.to !== '') c.push(lte(vendorPaymentVouchers.createdAt, sql`(${f.to}::date + 1) - interval '1 microsecond'`));
  if (withView) c.push(inArray(vendorPaymentVouchers.status, [...statusesOfView(f.view)]));
  return c.filter((x): x is SQL => x !== undefined);
}

export interface VoucherTotals {
  count: number;
  byCurrency: { currency: string; amount: string; cash: string }[];
}

/** Figures over everything the filter matches, not only the page on screen: how many, and what they come to in each currency. */
export async function voucherTotals(db: DrizzleDb, companyId: string, f: VoucherFilter): Promise<VoucherTotals> {
  const rows = await db
    .select({ currency: vendorPaymentVouchers.currency, n: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${vendorPaymentVouchers.amount}), 0)::text`, cash: sql<string>`coalesce(sum(${vendorPaymentVouchers.cashAmount}), 0)::text` })
    .from(vendorPaymentVouchers)
    .leftJoin(vendors, eq(vendors.id, vendorPaymentVouchers.vendorId))
    .where(and(...voucherConditions(companyId, f)))
    .groupBy(vendorPaymentVouchers.currency)
    .orderBy(vendorPaymentVouchers.currency);
  return { count: rows.reduce((n, r) => n + r.n, 0), byCurrency: rows.map((r) => ({ currency: r.currency, amount: r.amount, cash: r.cash })) };
}

export interface VoucherExportRow {
  number: string | null;
  status: string;
  kind: string;
  vendorName: string;
  methodName: string;
  currency: string;
  amount: string;
  withholding: string;
  discount: string;
  cash: string;
  createdOn: string;
  paidOn: string | null;
  reference: string | null;
}

/** Every voucher the filter matches, newest first, or null when there are more than a file holds. */
export async function exportVouchers(db: DrizzleDb, companyId: string, f: VoucherFilter): Promise<VoucherExportRow[] | null> {
  const found = await db
    .select({ v: vendorPaymentVouchers, vendorName: sql<string>`coalesce(${vendors.legalName}, ${vendorPaymentVouchers.payeeName}, '')`, methodName: paymentMethods.name })
    .from(vendorPaymentVouchers)
    .leftJoin(vendors, eq(vendors.id, vendorPaymentVouchers.vendorId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, vendorPaymentVouchers.methodId))
    .where(and(...voucherConditions(companyId, f)))
    .orderBy(desc(vendorPaymentVouchers.createdAt), desc(vendorPaymentVouchers.id))
    .limit(VOUCHER_EXPORT_MAX + 1);
  if (found.length > VOUCHER_EXPORT_MAX) return null;
  return found.map(({ v, vendorName, methodName }) => ({
    number: v.number,
    status: v.status,
    kind: v.kind,
    vendorName,
    methodName,
    currency: v.currency,
    amount: v.amount,
    withholding: v.withholdingAmount,
    discount: v.discountAmount,
    cash: v.cashAmount,
    createdOn: v.createdAt.toISOString().slice(0, 10),
    paidOn: v.paidOn,
    reference: v.paymentReference,
  }));
}
