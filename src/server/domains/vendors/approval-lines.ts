import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { purchaseOrderLines, purchaseOrders, purchaseRequisitionLines, purchaseRequisitions } from '@/server/db/drizzle/schema';
import type { ApprovalLineProvider } from '@/server/kernel/approvals/document-lines';
import { decodeCursor } from '@/server/domains/lookups/request';
import { pageOf } from '@/server/domains/settings/paging';

const isId = (v: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** The lines of a purchase requisition, largest estimated value first. The value index (document, value, id) makes every page cost the same. */
export const requisitionLines: ApprovalLineProvider = {
  async read(db: DrizzleDb, companyId, documentId, cursor, size) {
    if (!isId(documentId)) return null;
    const [head] = await db.select({ currency: purchaseRequisitions.currency }).from(purchaseRequisitions).where(and(eq(purchaseRequisitions.id, documentId), eq(purchaseRequisitions.companyId, companyId)));
    if (head === undefined) return null;
    const value = sql`(${purchaseRequisitionLines.quantity} * ${purchaseRequisitionLines.estimatedUnitPrice})`;
    const [sum] = await db
      .select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${value}), 0)::numeric(18,2)::text` })
      .from(purchaseRequisitionLines)
      .where(eq(purchaseRequisitionLines.requisitionId, documentId));
    const at = cursor === null || cursor === '' ? null : decodeCursor(cursor);
    const found = await db
      .select({ id: purchaseRequisitionLines.id, no: purchaseRequisitionLines.position, description: purchaseRequisitionLines.description, quantity: purchaseRequisitionLines.quantity, unit: purchaseRequisitionLines.unit, unitPrice: purchaseRequisitionLines.estimatedUnitPrice, amount: sql<string>`${value}::text` })
      .from(purchaseRequisitionLines)
      .where(and(eq(purchaseRequisitionLines.requisitionId, documentId), at === null ? undefined : sql`(${value}, ${purchaseRequisitionLines.id}) < (${at.k}::numeric, ${at.id}::uuid)`))
      .orderBy(sql`${value} desc`, sql`${purchaseRequisitionLines.id} desc`)
      .limit(size + 1);
    const page = pageOf(found, size, (r) => ({ k: r.amount, id: r.id }));
    return { count: sum?.count ?? 0, total: sum?.total ?? '0', currency: head.currency, nextCursor: page.nextCursor, rows: page.rows.map((r) => ({ ...r, amount: Number(r.amount).toFixed(2) })) };
  },
};

/** The lines of a purchase order, largest line total first. */
export const purchaseOrderApprovalLines: ApprovalLineProvider = {
  async read(db: DrizzleDb, companyId, documentId, cursor, size) {
    if (!isId(documentId)) return null;
    const [head] = await db.select({ currency: purchaseOrders.currency }).from(purchaseOrders).where(and(eq(purchaseOrders.id, documentId), eq(purchaseOrders.companyId, companyId)));
    if (head === undefined) return null;
    const [sum] = await db
      .select({ count: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${purchaseOrderLines.lineTotal}), 0)::text` })
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.poId, documentId));
    const at = cursor === null || cursor === '' ? null : decodeCursor(cursor);
    const found = await db
      .select({ id: purchaseOrderLines.id, no: purchaseOrderLines.position, description: purchaseOrderLines.description, quantity: purchaseOrderLines.quantity, unit: purchaseOrderLines.unit, unitPrice: purchaseOrderLines.unitPrice, amount: sql<string>`${purchaseOrderLines.lineTotal}::text` })
      .from(purchaseOrderLines)
      .where(and(eq(purchaseOrderLines.poId, documentId), at === null ? undefined : sql`(${purchaseOrderLines.lineTotal}, ${purchaseOrderLines.id}) < (${at.k}::numeric, ${at.id}::uuid)`))
      .orderBy(sql`${purchaseOrderLines.lineTotal} desc`, sql`${purchaseOrderLines.id} desc`)
      .limit(size + 1);
    const page = pageOf(found, size, (r) => ({ k: r.amount, id: r.id }));
    return { count: sum?.count ?? 0, total: sum?.total ?? '0', currency: head.currency, nextCursor: page.nextCursor, rows: page.rows };
  },
};
