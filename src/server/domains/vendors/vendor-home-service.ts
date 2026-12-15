import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { prequalEntries, procurementCategories, purchaseOrders, rfqInvitations, rfqs, supplierInvoices, vendorDocumentTypes, vendorDocuments, vendorLedgerEntries, vendorPaymentVouchers } from '@/server/db/drizzle/schema';
import type { HomeSummary } from '@/lib/vendor-home';

const SOON_DAYS = 60;

/**
 * What is waiting for a vendor, worked out in a few set-based queries (never a query per order or request): quotations to answer, orders to
 * confirm, invoices sent back, documents about to lapse, prequalification to finish, what is owed and the last payment.
 */
export class VendorHomeService {
  constructor(private readonly db: DrizzleDb) {}

  async summary(companyId: string, vendorId: string, now: Date, today: string): Promise<HomeSummary> {
    const open = and(
      eq(rfqInvitations.vendorId, vendorId),
      eq(rfqs.status, 'issued'),
      sql`${rfqs.deadline} > ${now.toISOString()}::timestamptz`,
      sql`${rfqInvitations.status} <> 'declined'`,
      sql`${rfqInvitations.decision} <> 'rejected'`,
      sql`(${rfqInvitations.decision} = 'revision_requested' OR NOT EXISTS (SELECT 1 FROM rfq_quotes q WHERE q.rfq_id = ${rfqs.id} AND q.vendor_id = ${vendorId}::uuid AND q.status = 'submitted'))`,
    );
    const [requests, requestCount, orders, orderCount, invoices, docs, nextDoc, prequal, openCats, owed, paid] = await Promise.all([
      this.db.select({ id: rfqs.id, number: rfqs.number, title: rfqs.title, deadline: rfqs.deadline }).from(rfqInvitations).innerJoin(rfqs, eq(rfqs.id, rfqInvitations.rfqId)).where(open).orderBy(asc(rfqs.deadline)).limit(5),
      this.db.select({ n: sql<number>`count(*)::int` }).from(rfqInvitations).innerJoin(rfqs, eq(rfqs.id, rfqInvitations.rfqId)).where(open),
      this.db.select({ id: purchaseOrders.id, number: purchaseOrders.number, total: purchaseOrders.total, currency: purchaseOrders.currency, sentAt: purchaseOrders.sentAt, expectedDate: purchaseOrders.expectedDate }).from(purchaseOrders).where(and(eq(purchaseOrders.vendorId, vendorId), eq(purchaseOrders.status, 'sent'))).orderBy(desc(purchaseOrders.sentAt)).limit(5),
      this.db.select({ n: sql<number>`count(*)::int` }).from(purchaseOrders).where(and(eq(purchaseOrders.vendorId, vendorId), eq(purchaseOrders.status, 'sent'))),
      this.db.select({ needAction: sql<number>`count(*) FILTER (WHERE ${supplierInvoices.state} = 'returned')::int`, inDraft: sql<number>`count(*) FILTER (WHERE ${supplierInvoices.state} = 'draft')::int` }).from(supplierInvoices).where(eq(supplierInvoices.vendorId, vendorId)),
      this.db
        .select({
          expiring: sql<number>`count(*) FILTER (WHERE ${vendorDocuments.status} IN ('valid', 'submitted') AND ${vendorDocuments.expiresOn} IS NOT NULL AND ${vendorDocuments.expiresOn} <= (${today}::date + ${SOON_DAYS}::int))::int`,
          notAccepted: sql<number>`count(*) FILTER (WHERE ${vendorDocuments.status} IN ('invalid', 'expired'))::int`,
        })
        .from(vendorDocuments)
        .where(eq(vendorDocuments.vendorId, vendorId)),
      this.db
        .select({ name: vendorDocumentTypes.name, expiresOn: vendorDocuments.expiresOn })
        .from(vendorDocuments)
        .innerJoin(vendorDocumentTypes, eq(vendorDocumentTypes.id, vendorDocuments.documentTypeId))
        .where(and(eq(vendorDocuments.vendorId, vendorId), inArray(vendorDocuments.status, ['valid', 'submitted']), sql`${vendorDocuments.expiresOn} IS NOT NULL AND ${vendorDocuments.expiresOn} <= (${today}::date + ${SOON_DAYS}::int)`))
        .orderBy(asc(vendorDocuments.expiresOn))
        .limit(1),
      this.db.select({ n: sql<number>`count(*)::int` }).from(prequalEntries).where(and(eq(prequalEntries.vendorId, vendorId), inArray(prequalEntries.status, ['draft', 'revision_requested']))),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(procurementCategories)
        .where(and(eq(procurementCategories.companyId, companyId), eq(procurementCategories.status, 'open'), sql`NOT EXISTS (SELECT 1 FROM prequal_entries e WHERE e.category_id = ${procurementCategories.id} AND e.vendor_id = ${vendorId}::uuid AND e.status IN ('draft', 'submitted', 'in_review', 'revision_requested', 'approved', 'suspended'))`)),
      this.db
        .select({ currency: vendorLedgerEntries.currency, amount: sql<string>`COALESCE(SUM(${vendorLedgerEntries.remainingAmount}), 0)::text`, count: sql<number>`count(*)::int`, nextDue: sql<string | null>`MIN(${vendorLedgerEntries.dueDate})::text` })
        .from(vendorLedgerEntries)
        .where(and(eq(vendorLedgerEntries.companyId, companyId), eq(vendorLedgerEntries.vendorId, vendorId), eq(vendorLedgerEntries.documentType, 'invoice'), sql`${vendorLedgerEntries.remainingAmount} > 0`))
        .groupBy(vendorLedgerEntries.currency),
      this.db.select({ paidAt: vendorPaymentVouchers.paidAt, amount: vendorPaymentVouchers.amount, currency: vendorPaymentVouchers.currency }).from(vendorPaymentVouchers).where(and(eq(vendorPaymentVouchers.vendorId, vendorId), eq(vendorPaymentVouchers.status, 'paid'))).orderBy(desc(vendorPaymentVouchers.paidAt)).limit(1),
    ]);
    const d = docs[0];
    const next = nextDoc[0];
    const last = paid[0];
    return {
      requests: { toAnswer: requestCount[0]?.n ?? 0, items: requests.map((r) => ({ id: r.id, number: r.number ?? '', title: r.title, deadline: r.deadline.toISOString() })) },
      orders: { toConfirm: orderCount[0]?.n ?? 0, items: orders.map((o) => ({ id: o.id, number: o.number ?? '', total: o.total, currency: o.currency, sentAt: o.sentAt?.toISOString() ?? null, expectedDate: o.expectedDate })) },
      invoices: { needAction: invoices[0]?.needAction ?? 0, inDraft: invoices[0]?.inDraft ?? 0 },
      documents: { expiring: d?.expiring ?? 0, notAccepted: d?.notAccepted ?? 0, next: next === undefined || next.expiresOn === null ? null : { name: next.name, expiresOn: next.expiresOn } },
      prequal: { toFinish: prequal[0]?.n ?? 0, open: openCats[0]?.n ?? 0 },
      owed: owed.map((o) => ({ currency: o.currency, amount: o.amount, count: o.count, nextDue: o.nextDue })),
      lastPayment: last?.paidAt === null || last === undefined ? null : { paidAt: last.paidAt.toISOString(), amount: last.amount, currency: last.currency },
    };
  }
}
