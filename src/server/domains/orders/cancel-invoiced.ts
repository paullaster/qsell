import { and, eq, sql } from 'drizzle-orm';
import { baseCurrencyOf } from '@/server/domains/currencies/base';
import { moneyWords } from '@/lib/money-words';
import { drizzleDb } from '@/server/db/drizzle/client';
import {
  approvalParkedActions,
  invoiceDocuments,
  orderBillings,
  orders,
} from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { afterCommit, withAfterCommit } from '@/server/kernel/after-commit';
import { OrderStages } from '@/server/domains/orders/stages';
import { InventoryReservationService } from '@/server/domains/inventory/reservation-service';
import type { Tx } from '@/server/domains/inventory/service';
import type { CreditAsk } from '@/lib/credit-units';
import { cancelProblem } from '@/lib/fulfilment';
import { broadcastRealtime } from '@/server/realtime';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export class CancelRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CancelRefused';
  }
}

/** True when a tax invoice (or a part invoice) has been issued for the order. */
export async function isInvoiced(
  orderId: string,
  db: typeof drizzleDb | Tx = drizzleDb,
): Promise<boolean> {
  const [doc] = await db
    .select({ id: invoiceDocuments.id })
    .from(invoiceDocuments)
    .where(
      and(eq(invoiceDocuments.orderId, orderId), eq(invoiceDocuments.documentType, 'tax_invoice')),
    )
    .limit(1);
  if (doc !== undefined) return true;
  const [part] = await db
    .select({ id: orderBillings.id })
    .from(orderBillings)
    .where(eq(orderBillings.orderId, orderId))
    .limit(1);
  return part !== undefined;
}

/** What cancelling would credit, read fresh each time: every line still on the invoice and the delivery invoice, or why it cannot be done. */
export async function planCancellation(
  orderId: string,
): Promise<{ lines: CreditAsk[]; delivery: boolean; amount: number }> {
  const view = await getContainer().creditNotes.creditableForOrder(orderId);
  const problem = cancelProblem(view.lines.map((l) => ({ issued: l.issuedQuantity })));
  if (problem !== null) throw new CancelRefused(problem);
  const lines = view.lines
    .filter((l) => l.remainingQuantity > 0)
    .map((l) => ({ productId: l.productId, quantity: l.remainingQuantity }));
  const delivery = view.deliveryInvoice !== null && view.deliveryInvoice.remaining > 0;
  const amount = round2(
    view.lines.reduce((n, l) => n + l.remainingAmount, 0) +
      (delivery ? (view.deliveryInvoice?.remaining ?? 0) : 0),
  );
  return { lines, delivery, amount };
}

/**
 * Cancels the order and gives the customer a full credit note for what was invoiced, in one transaction. It is run straight away when no
 * approval is needed, and by the approver's decision when a workflow holds it. Nothing has left the store, which is checked again here
 * because an approval can come days after it was asked for.
 */
export async function carryOutCancellation(
  tx: Tx,
  p: { orderId: string; reason: string; actor: string },
): Promise<{ creditNotes: string[] }> {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, p.orderId))
    .for('update')
    .limit(1);
  if (order === undefined) throw new CancelRefused('This order was not found.');
  if (order.status === 'cancelled') throw new CancelRefused('This order is already cancelled.');
  const plan = await planCancellation(p.orderId);
  const { creditNotes } = getContainer();
  const numbers: string[] = [];
  const note = { code: 'order_cancelled' as const, note: p.reason };
  if (plan.lines.length > 0)
    numbers.push(
      (
        await creditNotes.issueForOrder(
          { orderId: p.orderId, lines: plan.lines, reason: note, issuedBy: p.actor },
          tx,
        )
      ).creditNoteNo,
    );
  if (plan.delivery)
    numbers.push(
      (
        await creditNotes.issueForDelivery(
          { orderId: p.orderId, reason: note, issuedBy: p.actor },
          tx,
        )
      ).creditNoteNo,
    );
  await OrderStages.moveIn(tx, p.orderId, 'cancelled', 'cancelled', {
    reasonCode: 'cancelled',
    message: p.reason,
    detail: { by: p.actor, creditNotes: numbers },
    fields: { internalNotes: `${order.internalNotes ?? ''}\n[cancelled] ${p.reason}`.trim() },
  });
  afterCommit(tx, async () => {
    await InventoryReservationService.releaseOrder(
      p.orderId,
      `order cancelled: ${p.reason}`,
      p.actor,
    );
    const updated = await getContainer().orders.getById(p.orderId);
    if (updated) void broadcastRealtime('order_updated', updated);
  });
  return { creditNotes: numbers };
}

export type CancelInvoicedOutcome =
  { status: 'cancelled'; creditNotes: string[] } | { status: 'pending_approval'; message: string };

/** Cancels an invoiced order: a full credit note through the credit-note approval, and the order is cancelled when it is issued. */
export async function cancelInvoicedOrder(
  orderId: string,
  reason: string,
  actor: string,
): Promise<CancelInvoicedOutcome> {
  const text = reason.trim();
  if (text === '') throw new CancelRefused('Say why the order is cancelled.');
  if (await pendingCancellation(orderId))
    throw new CancelRefused('The cancellation of this order is already waiting for approval.');
  const plan = await planCancellation(orderId);
  const { creditNotes, approvalGate } = getContainer();
  const preview = await creditNotes.previewForOrder(orderId, plan.lines);
  const outcome = await approvalGate.gate(
    {
      trigger: 'credit_note.requested',
      companyId: preview.companyId,
      branchId: preview.branchId,
      requestedBy: actor,
      amount: plan.amount,
      facts: { reasonCode: 'order_cancelled', isFullReturn: true },
      action: 'order_cancel',
      payload: { orderId, reason: text },
      summary: `Cancel order ${preview.orderNumber} and credit ${moneyWords(plan.amount, await baseCurrencyOf(getContainer().db, preview.companyId))} to the customer.`,
    },
    async () =>
      await withAfterCommit(
        drizzleDb,
        async (tx) => await carryOutCancellation(tx, { orderId, reason: text, actor }),
      ),
  );
  if (outcome.parked) return { status: 'pending_approval', message: outcome.message };
  return { status: 'cancelled', creditNotes: outcome.value.creditNotes };
}

/** True while a cancellation of this order waits for its approval. */
export async function pendingCancellation(orderId: string): Promise<boolean> {
  const rows = await drizzleDb
    .select({ id: approvalParkedActions.id })
    .from(approvalParkedActions)
    .where(
      and(
        eq(approvalParkedActions.action, 'order_cancel'),
        eq(approvalParkedActions.status, 'parked'),
        sql`${approvalParkedActions.payload}->>'orderId' = ${orderId}`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}
