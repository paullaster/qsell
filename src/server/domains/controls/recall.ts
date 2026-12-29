import { and, eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { approvalRequests, pettyCashVouchers, supplierInvoices, vendorPaymentBatches, purchaseOrderAmendments, purchaseOrders, stockDocuments, vendorAdvancePayments, vendorPaymentVouchers } from '@/server/db/drizzle/schema';
import { ApprovalError } from '@/server/kernel/approvals/engine';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import { standingByKind, type StepStanding } from './step-approval';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
const NOTE = 'Recalled by the person who sent it.';

/**
 * The documents that wait for approval in a state of their own and that the person who sent them may take back: how to read who sent it and whether it is
 * waiting, and how to put it back to a draft (the same method the approval module uses when a request is withdrawn, so the document and its history change
 * the way they do then). One place, so a new kind of document is added here and on its screen, not in a method of its own.
 */
interface Recallable {
  /** The approval module's name for the document. */
  kind: string;
  noun: string;
  read: (tx: Tx, companyId: string, id: string) => Promise<{ waiting: boolean; sender: string | null } | null>;
  /** Puts the document back as a draft. `actor` is the person recalling. */
  back: (tx: Tx, id: string, ctx: FinanceContext) => Promise<void>;
  /** True where the approval module's own handler already puts the document back when its request is closed; false where it leaves the document alone (a step the approvers permit), so it is put back here. */
  handlerReverts: boolean;
}

export type RecallKey = 'payment_run' | 'supplier_invoice' | 'sales_order' | 'sales_quote' | 'refund' | 'credit_adjustment' | 'purchase_order' | 'vendor_payment' | 'petty_cash_voucher' | 'vendor_advance' | 'po_amendment' | 'stock_transfer' | 'stock_count';

const services = async () => (await import('@/server/di/container')).getContainer();

/** A document the approval module holds and puts back itself when its request is closed: waiting means a request is pending, and the sender is who sent that request. */
const heldByWorkflow = (kind: string, noun: string): Recallable => ({
  kind,
  noun,
  read: async (tx, companyId, id) => {
    const [r] = await tx
      .select({ sender: approvalRequests.requestedBy })
      .from(approvalRequests)
      .where(and(eq(approvalRequests.companyId, companyId), eq(approvalRequests.documentKind, kind), eq(approvalRequests.documentId, id), eq(approvalRequests.status, 'pending')))
      .limit(1);
    return { waiting: r !== undefined, sender: r?.sender ?? null };
  },
  back: () => Promise.reject(new FinanceError('WRONG_STATE', `This ${noun} is not waiting for approval.`)),
  handlerReverts: true,
});

const REGISTRY: Record<RecallKey, Recallable> = {
  payment_run: {
    // The run itself is approved voucher by voucher; its own state has no request, so the approval module finds nothing to close here and the run puts itself back, closing each voucher's request.
    kind: 'vendor_payment_run_approval',
    noun: 'payment run',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ status: vendorPaymentBatches.status, sender: vendorPaymentBatches.createdBy, company: vendorPaymentBatches.companyId }).from(vendorPaymentBatches).where(eq(vendorPaymentBatches.id, id)).for('update');
      return r?.company === companyId ? { waiting: r.status === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id, ctx) => await (await services()).paymentRuns.recallIn(tx, ctx, id),
    handlerReverts: false,
  },
  supplier_invoice: {
    kind: 'vendor_invoice',
    noun: 'supplier invoice',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ state: supplierInvoices.state, sender: supplierInvoices.sentForApprovalBy, company: supplierInvoices.companyId }).from(supplierInvoices).where(eq(supplierInvoices.id, id)).for('update');
      return r?.company === companyId ? { waiting: r.state === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id) => await (await services()).supplierInvoices.backFromWorkflow(tx, id, NOTE),
    handlerReverts: true,
  },
  sales_order: heldByWorkflow('sales_order', 'order'),
  sales_quote: heldByWorkflow('sales_quote', 'quote'),
  refund: heldByWorkflow('refund', 'refund'),
  credit_adjustment: heldByWorkflow('credit_adjustment', 'credit adjustment'),
  purchase_order: {
    kind: 'vendor_po',
    noun: 'order',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ status: purchaseOrders.status, sender: purchaseOrders.createdBy, company: purchaseOrders.companyId }).from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
      return r?.company === companyId ? { waiting: r.status === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id) => await (await services()).purchaseOrders.backFromWorkflow(tx, id, NOTE),
    handlerReverts: true,
  },
  vendor_payment: {
    kind: 'vendor_payment',
    noun: 'payment voucher',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ status: vendorPaymentVouchers.status, sender: vendorPaymentVouchers.createdBy, company: vendorPaymentVouchers.companyId }).from(vendorPaymentVouchers).where(eq(vendorPaymentVouchers.id, id)).for('update');
      return r?.company === companyId ? { waiting: r.status === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id) => await (await services()).vendorPayments.backFromWorkflow(tx, id, NOTE),
    handlerReverts: true,
  },
  petty_cash_voucher: {
    kind: 'petty_cash_voucher',
    noun: 'petty cash voucher',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ status: pettyCashVouchers.status, sender: pettyCashVouchers.createdBy, company: pettyCashVouchers.companyId }).from(pettyCashVouchers).where(eq(pettyCashVouchers.id, id)).for('update');
      return r?.company === companyId ? { waiting: r.status === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id) => await (await services()).pettyCash.backFromWorkflow(tx, id, NOTE),
    handlerReverts: true,
  },
  vendor_advance: {
    kind: 'vendor_advance',
    noun: 'advance payment',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ status: vendorAdvancePayments.status, sender: vendorAdvancePayments.createdBy, company: vendorAdvancePayments.companyId }).from(vendorAdvancePayments).where(eq(vendorAdvancePayments.id, id)).for('update');
      return r?.company === companyId ? { waiting: r.status === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id) => await (await services()).advances.backFromWorkflow(tx, id, NOTE),
    handlerReverts: true,
  },
  po_amendment: {
    kind: 'po_amendment',
    noun: 'change to the order',
    read: async (tx, companyId, id) => {
      const [r] = await tx
        .select({ status: purchaseOrderAmendments.status, sender: purchaseOrderAmendments.proposedBy, company: purchaseOrders.companyId })
        .from(purchaseOrderAmendments)
        .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderAmendments.poId))
        .where(eq(purchaseOrderAmendments.id, id))
        .for('update', { of: purchaseOrderAmendments });
      return r?.company === companyId ? { waiting: r.status === 'pending_approval', sender: r.sender } : null;
    },
    back: async (tx, id) => await (await services()).purchaseOrders.withdrawAmendmentIn(tx, id),
    handlerReverts: false,
  },
  stock_transfer: {
    kind: 'stock_transfer',
    noun: 'transfer',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ state: stockDocuments.state, sender: stockDocuments.requestedBy }).from(stockDocuments).where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'transfer'))).for('update');
      return r === undefined ? null : { waiting: r.state === 'requested', sender: r.sender };
    },
    back: async (tx, id, ctx) => await (await services()).stockTransfers.recallIn(tx, ctx.companyId, { id: ctx.actor.id ?? '' }, id),
    handlerReverts: false,
  },
  stock_count: {
    kind: 'stock_count',
    noun: 'count',
    read: async (tx, companyId, id) => {
      const [r] = await tx.select({ state: stockDocuments.state, sender: stockDocuments.createdBy }).from(stockDocuments).where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'count'))).for('update');
      return r === undefined ? null : { waiting: r.state === 'counted', sender: r.sender };
    },
    back: async (tx, id, ctx) => await (await services()).stockCounts.recallIn(tx, ctx.companyId, { id: ctx.actor.id ?? '' }, id),
    handlerReverts: false,
  },
};

export const isRecallKey = (value: unknown): value is RecallKey => typeof value === 'string' && Object.hasOwn(REGISTRY, value);

/** The person who sent it takes it back to a draft, with nothing to explain, until the first approver has approved it. */
export async function recallDocument(db: DrizzleDb, ctx: FinanceContext, key: RecallKey, id: string): Promise<void> {
  const entry = REGISTRY[key];
  const { getContainer } = await import('@/server/di/container');
  const { withAfterCommit } = await import('@/server/kernel/after-commit');
  await withAfterCommit(db, async (tx) => {
    const doc = await entry.read(tx, ctx.companyId, id);
    if (doc === null) throw new FinanceError('NOT_FOUND', `That ${entry.noun} does not exist.`);
    if (!doc.waiting) throw new FinanceError('WRONG_STATE', `This ${entry.noun} is not waiting for approval.`);
    const me = ctx.actor.id;
    if (me === null || doc.sender !== me) throw new FinanceError('NOT_YOURS', `Only the person who sent a ${entry.noun} can recall it.`);
    try {
      // With a workflow the approval module closes the request and the document's own handler puts it back; with none, it is put back here.
      const closed = await getContainer().approvals.recall(ctx.companyId, entry.kind, id, { userId: me }, tx);
      if (closed === 0 || !entry.handlerReverts) await entry.back(tx, id, ctx);
    } catch (error) {
      if (error instanceof ApprovalError) throw new FinanceError(error.code === 'ALREADY_STARTED' ? 'ALREADY_STARTED' : 'NOT_ALLOWED', error.message);
      throw error;
    }
  });
}

/** What the screen needs: whether it is waiting, who for, and whether the signed-in person may take it back. */
export async function recallStanding(db: DrizzleDb, companyId: string, key: RecallKey, id: string, userId: string | null): Promise<{ standing: StepStanding; canRecall: boolean }> {
  const entry = REGISTRY[key];
  const doc = await db.transaction(async (tx) => await entry.read(tx, companyId, id));
  if (doc?.waiting !== true) return { standing: { state: 'fixed', waitingOn: [], decidesInInbox: false }, canRecall: false };
  return { standing: await standingByKind(db, companyId, entry.kind, id, userId), canRecall: userId !== null && doc.sender === userId };
}
