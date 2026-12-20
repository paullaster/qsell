import { and, eq, inArray, notExists, sql, type AnyColumn } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { approvalRequests, pettyCashVouchers, purchaseOrders, users, vendorAdvancePayments, vendorPaymentVouchers, vendors } from '@/server/db/drizzle/schema';
import type { BuiltInPendingItem, BuiltInPendingSource } from '@/server/kernel/approvals/built-in-pending';

type Item = Omit<BuiltInPendingItem, 'kind' | 'kindLabel'>;

/** The people named on documents, by id, for the list. */
async function namesOf(db: DrizzleDb, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const clean = [...new Set(ids.filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x)))];
  if (clean.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, clean));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** An open engine request for the same document: then the inbox already lists it and it is left out here. */
const heldByWorkflow = (companyId: string, kind: string, documentId: AnyColumn) => (db: DrizzleDb) =>
  db.select({ id: approvalRequests.id }).from(approvalRequests).where(and(eq(approvalRequests.companyId, companyId), eq(approvalRequests.documentKind, kind), eq(approvalRequests.status, 'pending'), sql`${approvalRequests.documentId} = ${documentId}::text`));

/** The documents the built-in two-person rule holds: payment vouchers, advance payments, petty cash vouchers and purchase orders. */
export function pendingApprovalSources(db: DrizzleDb): BuiltInPendingSource[] {
  const money = (v: string) => Number(v).toFixed(2);
  return [
    {
      kind: 'vendor_payment',
      label: 'Payment voucher',
      permission: 'payment_vouchers:approve',
      async list(companyId): Promise<Item[]> {
        const rows = await db
          .select({ v: vendorPaymentVouchers, vendorName: vendors.legalName })
          .from(vendorPaymentVouchers)
          .leftJoin(vendors, eq(vendors.id, vendorPaymentVouchers.vendorId))
          .where(and(eq(vendorPaymentVouchers.companyId, companyId), eq(vendorPaymentVouchers.status, 'pending_approval'), notExists(heldByWorkflow(companyId, 'vendor_payment', vendorPaymentVouchers.id)(db))));
        const names = await namesOf(db, rows.map((r) => r.v.createdBy));
        return rows.map((r) => ({ id: r.v.id, title: `Payment to ${r.vendorName ?? r.v.payeeName ?? 'a payee'}`, amount: money(r.v.amount), currency: r.v.currency, requestedBy: r.v.createdBy, requestedByName: names.get(r.v.createdBy ?? '') ?? null, since: (r.v.submittedAt ?? r.v.updatedAt).toISOString(), href: `/admin/vendors/payments/${r.v.id}` }));
      },
    },
    {
      kind: 'vendor_advance',
      label: 'Advance payment',
      permission: 'advance_payments:approve',
      async list(companyId): Promise<Item[]> {
        const rows = await db
          .select({ a: vendorAdvancePayments, vendorName: vendors.legalName })
          .from(vendorAdvancePayments)
          .leftJoin(vendors, eq(vendors.id, vendorAdvancePayments.vendorId))
          .where(and(eq(vendorAdvancePayments.companyId, companyId), eq(vendorAdvancePayments.status, 'pending_approval'), notExists(heldByWorkflow(companyId, 'vendor_advance', vendorAdvancePayments.id)(db))));
        const names = await namesOf(db, rows.map((r) => r.a.createdBy));
        return rows.map((r) => ({ id: r.a.id, title: `${r.a.number ?? 'Advance'} to ${r.a.kind === 'supplier' ? (r.vendorName ?? '') : (r.a.payeeName ?? '')}`, amount: money(r.a.amount), currency: r.a.currency, requestedBy: r.a.createdBy, requestedByName: names.get(r.a.createdBy ?? '') ?? null, since: r.a.updatedAt.toISOString(), href: `/admin/finance/advances/${r.a.id}` }));
      },
    },
    {
      kind: 'petty_cash_voucher',
      label: 'Petty cash voucher',
      permission: 'petty_cash:approve',
      async list(companyId): Promise<Item[]> {
        const rows = await db.select().from(pettyCashVouchers).where(and(eq(pettyCashVouchers.companyId, companyId), eq(pettyCashVouchers.status, 'pending_approval'), notExists(heldByWorkflow(companyId, 'petty_cash_voucher', pettyCashVouchers.id)(db))));
        const names = await namesOf(db, rows.map((r) => r.createdBy));
        return rows.map((r) => ({ id: r.id, title: `Petty cash to ${r.payeeName}: ${r.description}`, amount: money(r.amount), currency: r.currency, requestedBy: r.createdBy, requestedByName: names.get(r.createdBy ?? '') ?? null, since: (r.submittedAt ?? r.updatedAt).toISOString(), href: `/admin/petty-cash/vouchers/${r.id}` }));
      },
    },
    {
      kind: 'vendor_po',
      label: 'Purchase order',
      permission: 'purchase_orders:approve',
      async list(companyId): Promise<Item[]> {
        const rows = await db
          .select({ p: purchaseOrders, vendorName: vendors.legalName })
          .from(purchaseOrders)
          .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
          .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.status, 'pending_approval'), notExists(heldByWorkflow(companyId, 'vendor_po', purchaseOrders.id)(db))));
        const names = await namesOf(db, rows.map((r) => r.p.createdBy));
        return rows.map((r) => ({ id: r.p.id, title: `Order ${r.p.number ?? ''} to ${r.vendorName}`.replace('  ', ' '), amount: money(r.p.total), currency: r.p.currency, requestedBy: r.p.createdBy, requestedByName: names.get(r.p.createdBy ?? '') ?? null, since: (r.p.submittedAt ?? r.p.updatedAt).toISOString(), href: `/admin/vendors/orders/${r.p.id}` }));
      },
    },
  ];
}
