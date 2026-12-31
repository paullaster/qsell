import { drizzleDb } from '@/server/db/drizzle/client';
import type { ApprovalEngine } from '@/server/kernel/approvals/engine';
import type { ParkedActions } from '@/server/kernel/approvals/parked-actions';
import { orderApprovalHandler } from '@/server/domains/orders/approval';
import {
  discountRuleApprovalHandler,
  rebateSettlementApprovalHandler,
  priceChangeExecutors,
  priceListApprovalHandler,
} from '@/server/domains/pricing/approval';
import { shiftApprovalHandler } from '@/server/domains/selling/shifts/shift-approval';
import { quoteApprovalHandler } from '@/server/domains/quotes/approval';
import { refundApprovalHandler } from '@/server/domains/finance/refund-approval';
import { creditAdjustmentApprovalHandler } from '@/server/domains/finance/credit-adjustment-approval';
import { vendorApprovalHandlers } from '@/server/domains/vendors/approval';
import { stepApprovalHandlers } from '@/server/domains/controls/step-approval';
import type { CreditNoteReason } from '@/server/domains/credit-notes/reasons';
import type { StockOp } from '@/server/domains/inventory/service';

/**
 * Tells the approval engine how each module's documents are held, released, rejected and
 * reopened. Modules are imported when an approval is acted on, not here, so the container can be
 * built without loading every domain.
 */
const payouts = async () => {
  const { getContainer } = await import('@/server/di/container');
  return getContainer().paymentEngine.disbursements;
};

import { purchaseOrderApprovalLines, requisitionLines } from '@/server/domains/vendors/approval-lines';

export function registerApprovalHandlers(engine: ApprovalEngine, gate: ParkedActions): void {
  engine.registerDocument('sales_order', orderApprovalHandler(drizzleDb));
  engine.registerDocument('shift_close', shiftApprovalHandler(drizzleDb));
  engine.registerDocument('sales_quote', quoteApprovalHandler(drizzleDb));
  engine.registerDocument('price_list', priceListApprovalHandler(drizzleDb));
  engine.registerDocument('discount_rule', discountRuleApprovalHandler(drizzleDb));
  engine.registerDocument('rebate_settlement', rebateSettlementApprovalHandler(drizzleDb));
  engine.registerDocument('refund', refundApprovalHandler(drizzleDb));
  engine.registerDocument('credit_adjustment', creditAdjustmentApprovalHandler(drizzleDb));
  engine.registerDocument('provider_operation', {
    onReleased: async (id, tx) => await (await payouts()).handler().onReleased(id, tx),
    onRejected: async (id, tx, info) => await (await payouts()).handler().onRejected(id, tx, info),
    onReopened: async (id, tx) => await (await payouts()).handler().onReopened(id, tx),
    onCanceled: async (id, tx) => await (await payouts()).handler().onCanceled?.(id, tx),
    describe: async (id) => (await (await payouts()).handler().describe?.(id)) ?? null,
  });

  for (const [kind, handler] of Object.entries(vendorApprovalHandlers(drizzleDb))) engine.registerDocument(kind, handler);
  engine.registerLines('purchase_requisition', requisitionLines);
  engine.registerLines('vendor_po', purchaseOrderApprovalLines);
  // "Approve this document" is one decision: when the approvers agree, the step is carried out for them in the name of the last approver.
  const asApprover = async (input: { companyId: string; approverId: string }) => {
    const { getContainer } = await import('@/server/di/container');
    return { container: getContainer(), ctx: { companyId: input.companyId, actor: { type: 'user' as const, id: input.approverId }, origin: { surface: 'approvals/inbox', action: 'approved_in_workflow' } } };
  };
  const completers = {
    'requisition.approve': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.requisitions.approve(ctx, i.documentId);
    },
    'contract.approve': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.contracts.approve(ctx, i.documentId);
    },
    'po.amend': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.purchaseOrders.decideAmendment(ctx, i.documentId, true, '');
    },
    'landed_cost.post': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.landedCosts.post(ctx, i.documentId);
    },
    'purchase_return.post': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.purchaseReturns.post(ctx, i.documentId);
    },
    'stock_return.post': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.stockReturns.post(ctx, i.documentId);
    },
    'credit_memo.approve': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.creditMemos.approve(ctx, i.documentId);
    },
    'bank_change.approve': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container, ctx } = await asApprover(i);
      await container.vendorBank.approve(ctx, i.documentId);
    },
    'count.approve': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container } = await asApprover(i);
      await container.stockCounts.approve(i.companyId, { id: i.approverId }, i.documentId);
    },
    'transfer.approve': async (i: { companyId: string; documentId: string; approverId: string }) => {
      const { container } = await asApprover(i);
      await container.stockTransfers.approve(i.companyId, { id: i.approverId }, i.documentId);
    },
  };
  for (const [kind, handler] of Object.entries(stepApprovalHandlers(drizzleDb, completers))) engine.registerDocument(kind, handler);

  gate.attach('price_list_change', priceChangeExecutors());

  gate.attach('customer_credit_settings', {
    enable_over_limit: {
      async execute(tx, row) {
        const { getContainer } = await import('@/server/di/container');
        const p = row.payload as { reason: { code: string; text?: string } };
        const result = await getContainer().customerCreditSettings.setAllowOverCreditLimit(row.companyId, true, p.reason, { type: 'user', id: row.requestedBy }, tx);
        return { ...result };
      },
    },
  });

  // A campaign held for approval is launched, in the approver's transaction, when the last approval is given.
  gate.attach('crm_campaign', {
    launch: {
      async execute(tx, row) {
        const { launchCampaign } = await import('@/server/domains/crm/campaigns');
        const p = row.payload as { campaignId: string };
        const done = await launchCampaign(tx as never, row.companyId, row.requestedBy, p.campaignId);
        return { audience: done.audience };
      },
      async onClosed(tx, row) {
        const { releaseCampaignHold } = await import('@/server/domains/crm/campaigns');
        await releaseCampaignHold(tx as never, row.companyId, (row.payload as { campaignId: string }).campaignId);
      },
    },
  });

  gate.attach('credit_note', {
    order_credit_note: {
      async execute(tx, row) {
        const { getContainer } = await import('@/server/di/container');
        const p = row.payload as {
          orderId: string;
          lines: { productId: string; quantity: number }[];
          reason: { code: CreditNoteReason; note?: string };
          restock?: boolean;
          /** Credits the delivery invoice rather than lines of the goods invoice. */
          delivery?: boolean;
          /** The return request this credit note settles, when it came from one. */
          returnRequestId?: string;
          returnReceiptId?: string;
        };
        if (p.delivery === true) {
          const cn = await getContainer().creditNotes.issueForDelivery({ orderId: p.orderId, reason: p.reason, issuedBy: row.requestedBy }, tx);
          return { creditNoteId: cn.id, creditNoteNo: cn.creditNoteNo };
        }
        // Issued in the approver's transaction, on behalf of the person who asked for it.
        const cn = await getContainer().creditNotes.issueForOrder(
          {
            orderId: p.orderId,
            lines: p.lines,
            reason: p.reason,
            issuedBy: row.requestedBy,
            restock: p.restock,
          },
          tx,
        );
        if (p.returnRequestId !== undefined) await getContainer().returnRequests.settle(tx, p.returnRequestId, { approvedBy: row.requestedBy, creditNoteId: cn.id, ...(p.returnReceiptId === undefined ? {} : { receiptId: p.returnReceiptId }) });
        return { creditNoteId: cn.id, creditNoteNo: cn.creditNoteNo };
      },
      async onClosed(tx, row, status) {
        const { getContainer } = await import('@/server/di/container');
        const id = (row.payload as { returnRequestId?: string }).returnRequestId;
        if (id !== undefined) await getContainer().returnRequests.unsettle(tx, id, status);
      },
    },
    order_cancel: {
      async execute(tx, row) {
        const { carryOutCancellation } = await import('@/server/domains/orders/cancel-invoiced');
        const p = row.payload as { orderId: string; reason: string };
        const done = await carryOutCancellation(tx, { orderId: p.orderId, reason: p.reason, actor: row.requestedBy });
        return { creditNotes: done.creditNotes };
      },
    },
  });

  gate.attach('stock_adjustment', {
    stock_operation: {
      async execute(tx, row) {
        const { InventoryDomainService } = await import('@/server/domains/inventory/service');
        const result = await InventoryDomainService.applyOp(
          tx,
          row.companyId,
          row.payload as unknown as StockOp,
        );
        return { ...result };
      },
    },
  });
}
