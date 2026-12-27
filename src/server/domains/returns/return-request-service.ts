import { baseUnitCodes } from '@/server/domains/units/product-units';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { orders, returnReceiptLines, returnReceipts, returnRequests } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { CUSTOMER_RETURN_REASONS, requestProblem, type RequestedLine } from '@/lib/returns/return-request';
import { CreditNoteError, type CreditNoteService } from '@/server/domains/credit-notes/service';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { Tx } from '@/server/domains/inventory/service';
import type { CountedCredit, ReturnActor, ReturnReceiptService } from './return-receipt-service';
import type { ReturnCreditTiming } from '@/lib/returns/return-credit';
import { owedBackForNotes } from '@/server/domains/orders/order-standing';

export class ReturnRequestError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'INVALID' | 'NOT_WAITING' | 'NOT_ELIGIBLE', message: string) {
    super(message);
    this.name = 'ReturnRequestError';
  }
}

export interface ReturnRequestRow {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  at: string;
  lines: { productId: string; description: string; quantity: number; /** The unit of measure of the item, for its own column. */ unit: string }[];
  reasonCode: string;
  note: string | null;
  status: string;
  /** Who started it. */
  origin: 'customer' | 'staff';
  decisionNote: string | null;
  creditNoteNo: string | null;
}

/** Why nothing new can be started while a request on the order waits, in the words of whoever is asking. */
function waitingWords(status: string, as: 'customer' | 'staff'): string {
  if (status === 'awaiting_goods') return as === 'customer' ? 'Your request was accepted. The credit follows once the goods are counted back in.' : 'A return on this order is waiting for its goods. The credit follows once they are counted in.';
  if (status === 'awaiting_approval') return as === 'customer' ? 'Your request has been accepted and is waiting for approval.' : 'A return on this order is waiting for approval.';
  return as === 'customer' ? 'Your request is with the shop. You can withdraw it below.' : 'A return request on this order is waiting for a decision. Decide it first.';
}

/**
 * A customer's request to send goods back. The customer asks from their own order page, for what is still returnable on it; the shop accepts
 * (a credit note is issued with the goods expected back, so the goods-in and refund follow the usual steps) or declines with a reason.
 */
export class ReturnRequestService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly credits: () => CreditNoteService,
    private readonly decisions?: DecisionLog,
    private readonly receipts?: () => ReturnReceiptService,
    private readonly timing?: (companyId: string) => Promise<ReturnCreditTiming>,
  ) {}

  /**
   * What may be sent back from this order now: only goods that have left the store, and only what has not been credited already. The
   * words differ for the customer and for staff; the rule does not.
   */
  async formFor(orderId: string, as: 'customer' | 'staff' = 'customer'): Promise<{ eligible: boolean; why: string | null; lines: { productId: string; description: string; remaining: number; unitPrice: number; unit: string }[]; requests: ReturnRequestRow[] }> {
    const requests = await this.ofOrder(orderId);
    const [order] = await this.db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).limit(1);
    if (order === undefined) return { eligible: false, why: 'This order was not found.', lines: [], requests };
    if (['cancelled', 'failed', 'refunded'].includes(order.status)) return { eligible: false, why: 'This order is closed, so nothing can be returned on it.', lines: [], requests };
    let view: Awaited<ReturnType<CreditNoteService['creditableForOrder']>>;
    try {
      view = await this.credits().creditableForOrder(orderId);
    } catch (error) {
      if (error instanceof CreditNoteError) return { eligible: false, why: error.message, lines: [], requests };
      throw error;
    }
    if (!view.hasTaxInvoice) return { eligible: false, why: 'This order has no invoice yet.', lines: [], requests };
    const units = await baseUnitCodes(this.db, view.lines.map((l) => l.productId));
    const lines = view.lines.filter((l) => l.returnableQuantity > 0).map((l) => ({ productId: l.productId, description: l.description, remaining: l.returnableQuantity, unitPrice: l.unitPrice, unit: l.unit?.code ?? units.get(l.productId) ?? '' }));
    const waiting = requests.find((r) => ['requested', 'awaiting_goods', 'awaiting_approval'].includes(r.status));
    if (lines.length === 0) {
      if (!view.lines.some((l) => l.issuedQuantity > 0)) {
        return { eligible: false, why: as === 'customer' ? 'Goods can be sent back once they have reached you.' : 'Nothing on this order has left the store yet. Cancel the order instead.', lines: [], requests };
      }
      return { eligible: false, why: 'Everything that went out on this order has already been returned.', lines: [], requests };
    }
    if (waiting !== undefined) {
      return { eligible: false, why: waitingWords(waiting.status, as), lines, requests };
    }
    return { eligible: true, why: null, lines, requests };
  }

  async create(companyId: string, userId: string, input: { orderId: string; lines: RequestedLine[]; reason: unknown; note: string }, origin: 'customer' | 'staff' = 'customer'): Promise<{ id: string }> {
    const form = await this.formFor(input.orderId, origin);
    if (!form.eligible) throw new ReturnRequestError('NOT_ELIGIBLE', form.why ?? 'This order cannot be returned.');
    const note = input.note.trim();
    const problem = requestProblem(input.lines, new Map(form.lines.map((l) => [l.productId, l.remaining])), input.reason, note);
    if (problem !== null) throw new ReturnRequestError('INVALID', problem);
    try {
      const [made] = await this.db
        .insert(returnRequests)
        .values({ companyId, orderId: input.orderId, requestedBy: userId, lines: input.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })), reasonCode: String(input.reason), note: trimToNull(note), origin })
        .returning({ id: returnRequests.id });
      if (made === undefined) throw new ReturnRequestError('INVALID', 'The request could not be saved.');
      await this.decisions?.record({ companyId, subject: { type: 'return_request', id: made.id }, action: 'return_request.created', actor: { type: 'user', id: userId }, to: 'requested', inputs: { orderId: input.orderId, reason: String(input.reason) } }).catch(() => undefined);
      return { id: made.id };
    } catch (error) {
      if (error instanceof ReturnRequestError) throw error;
      if (String((error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code) === '23505') throw new ReturnRequestError('NOT_ELIGIBLE', 'A request on this order is already waiting.');
      throw error;
    }
  }

  /** The customer takes their request back, while it waits. */
  async withdraw(userId: string, requestId: string): Promise<void> {
    const done = await this.db.update(returnRequests).set({ status: 'cancelled', updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.requestedBy, userId), eq(returnRequests.status, 'requested'))).returning({ id: returnRequests.id });
    if (done.length === 0) throw new ReturnRequestError('NOT_WAITING', 'This request is not waiting any more.');
  }

  async ofOrder(orderId: string): Promise<ReturnRequestRow[]> {
    return await this.rows(sql`rr.order_id = ${orderId}`, 20);
  }

  /** The requests for the shop to decide, waiting ones first. */
  async list(companyId: string, status: 'requested' | 'decided' | 'all', limit = 100): Promise<ReturnRequestRow[]> {
    const where = { requested: sql`rr.status = 'requested'`, decided: sql`rr.status <> 'requested'`, all: sql`TRUE` }[status];
    return await this.rows(sql`rr.company_id = ${companyId}::uuid AND ${where}`, limit);
  }

  private async rows(where: ReturnType<typeof sql>, limit: number): Promise<ReturnRequestRow[]> {
    const found = await this.db.execute<{ id: string; order_id: string; order_number: string; customer_name: string | null; at: string; lines: { productId: string; quantity: number }[]; reason_code: string; note: string | null; status: string; origin: 'customer' | 'staff'; decision_note: string | null; credit_note_no: string | null }>(sql`
      SELECT rr.id::text AS id, rr.order_id, o.order_number, (SELECT d.customer_name FROM invoice_documents d WHERE d.order_id = rr.order_id AND d.customer_name <> '' LIMIT 1) AS customer_name,
             rr.created_at::text AS at, rr.lines, rr.reason_code, rr.note, rr.status, rr.origin, rr.decision_note, cn.credit_note_no
        FROM return_requests rr JOIN orders o ON o.id = rr.order_id LEFT JOIN credit_notes cn ON cn.id = rr.credit_note_id
       WHERE ${where}
       ORDER BY (rr.status = 'requested') DESC, rr.created_at DESC LIMIT ${limit}`);
    const ids = [...new Set([...found].flatMap((r) => r.lines.map((l) => l.productId)))];
    const orderIds = [...new Set([...found].map((r) => r.order_id))];
    // The name the customer bought it under is the one on their order; the catalogue name is only a fallback.
    const names = new Map<string, string>();
    if (ids.length > 0) {
      const named = await this.db.execute<{ id: string; name: string }>(sql`SELECT id, name FROM products WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
      for (const n of named) names.set(n.id, n.name);
      const sold = await this.db.execute<{ order_id: string; product_id: string; name: string }>(sql`SELECT order_id, product_id, product_name AS name FROM order_items WHERE order_id IN (${sql.join(orderIds.map((i) => sql`${i}`), sql`, `)})`);
      for (const n of sold) names.set(`${n.order_id}:${n.product_id}`, n.name);
    }
    const units = await baseUnitCodes(this.db, ids);
    return [...found].map((r) => ({ id: r.id, orderId: r.order_id, orderNumber: r.order_number, customerName: r.customer_name ?? '', at: r.at, lines: r.lines.map((l) => ({ productId: l.productId, description: names.get(`${r.order_id}:${l.productId}`) ?? names.get(l.productId) ?? 'An item', quantity: l.quantity, unit: units.get(l.productId) ?? '' })), reasonCode: r.reason_code, note: r.note, status: r.status, origin: r.origin, decisionNote: r.decision_note, creditNoteNo: r.credit_note_no }));
  }

  /** The shop accepts: the credit note is issued with the goods expected back. A credit that needs an approver waits for one, and the request says so. */
  async approve(companyId: string, actorId: string, requestId: string): Promise<{ status: 'issued' | 'pending_approval' | 'awaiting_goods'; creditNoteNo: string | null; message: string | null; owedBack?: string }> {
    const [req] = await this.db.select().from(returnRequests).where(and(eq(returnRequests.id, requestId), eq(returnRequests.companyId, companyId))).limit(1);
    if (req === undefined) throw new ReturnRequestError('NOT_FOUND', 'That request could not be found.');
    if (req.status !== 'requested') throw new ReturnRequestError('NOT_WAITING', 'This request has been decided already.');
    const reason = CUSTOMER_RETURN_REASONS.find((r) => r.id === req.reasonCode);
    // A company that credits after the count asks for the goods first; the credit note follows when they are counted in.
    if (this.receipts !== undefined && this.timing !== undefined && (await this.timing(companyId)) === 'when_goods_counted') {
      return await this.acceptForGoods(companyId, actorId, req, reason?.credit ?? 'returned_goods');
    }
    try {
      const outcome = await this.credits().issueForOrderGated({
        orderId: req.orderId,
        lines: req.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        reason: { code: reason?.credit ?? 'returned_goods', note: has(req.note) ? req.note : (reason?.label ?? req.reasonCode) },
        issuedBy: actorId,
        restock: true,
        returnRequestId: requestId,
      });
      if (outcome.status === 'pending_approval') {
        await this.db.update(returnRequests).set({ status: 'awaiting_approval', decidedBy: actorId, updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'requested')));
        await this.decisions?.record({ companyId, subject: { type: 'return_request', id: requestId }, action: 'return_request.sent_for_approval', actor: { type: 'user', id: actorId }, from: 'requested', to: 'awaiting_approval' }).catch(() => undefined);
        return { status: 'pending_approval', creditNoteNo: null, message: outcome.message };
      }
      await this.db.update(returnRequests).set({ status: 'approved', decidedBy: actorId, decidedAt: new Date(), creditNoteId: outcome.creditNote.id, updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'requested')));
      await this.decisions?.record({ companyId, subject: { type: 'return_request', id: requestId }, action: 'return_request.approved', actor: { type: 'user', id: actorId }, from: 'requested', to: 'approved', inputs: { creditNote: outcome.creditNote.creditNoteNo } }).catch(() => undefined);
      const owed = await owedBackForNotes(this.db, [outcome.creditNote.id]).catch(() => null);
      return { status: 'issued', creditNoteNo: outcome.creditNote.creditNoteNo, message: null, ...(owed === null ? {} : { owedBack: owed }) };
    } catch (error) {
      if (error instanceof CreditNoteError) throw new ReturnRequestError('INVALID', error.message);
      throw error;
    }
  }

  /** Accepts the request and opens the receipt for its goods. No credit note yet: it is issued when the goods are counted in. */
  private async acceptForGoods(companyId: string, actorId: string, req: typeof returnRequests.$inferSelect, creditReason: string) {
    const view = await this.credits().creditableForOrder(req.orderId).catch((error: unknown) => {
      if (error instanceof CreditNoteError) throw new ReturnRequestError('INVALID', error.message);
      throw error;
    });
    for (const l of req.lines) {
      const line = view.lines.find((x) => x.productId === l.productId);
      if (line === undefined || l.quantity > line.returnableQuantity) {
        throw new ReturnRequestError('INVALID', `${line?.description ?? 'An item'}: ${line === undefined ? 'it is not on this order.' : `only ${line.returnableQuantity} went out and can still come back.`}`);
      }
    }
    const [order] = await this.db.select({ branchId: orders.branchId }).from(orders).where(eq(orders.id, req.orderId)).limit(1);
    const receipts = this.receipts;
    if (receipts === undefined) throw new ReturnRequestError('INVALID', 'Returns are not set up.');
    const made = await this.db.transaction(async (tx) => {
      const moved = await tx.update(returnRequests).set({ status: 'awaiting_goods', decidedBy: actorId, decidedAt: new Date(), updatedAt: new Date() }).where(and(eq(returnRequests.id, req.id), eq(returnRequests.status, 'requested'))).returning({ id: returnRequests.id });
      if (moved.length === 0) throw new ReturnRequestError('NOT_WAITING', 'This request has been decided already.');
      return await receipts().requestForRequest(tx, { companyId, requestId: req.id, creditReason, orderId: req.orderId, branchId: order?.branchId ?? null, lines: req.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })), requestedBy: actorId });
    });
    await this.decisions?.record({ companyId, subject: { type: 'return_request', id: req.id }, action: 'return_request.accepted_for_goods', actor: { type: 'user', id: actorId }, from: 'requested', to: 'awaiting_goods', inputs: { receipt: made.number } }).catch(() => undefined);
    return { status: 'awaiting_goods' as const, creditNoteNo: null, message: `Accepted. The credit note is issued once the goods are counted back in (return ${made.number}).` };
  }

  /**
   * The goods of a return have been counted in (or the count was closed short): the customer is credited for what actually arrived, through
   * the credit-note approval. Nothing arrived, nothing is credited. Safe to repeat: only a return still waiting for its credit is credited.
   */
  async creditForReceipt(a: Pick<ReturnActor, 'companyId' | 'actorId'>, receiptId: string): Promise<CountedCredit | null> {
    const [receipt] = await this.db.select().from(returnReceipts).where(and(eq(returnReceipts.id, receiptId), eq(returnReceipts.companyId, a.companyId))).limit(1);
    if (receipt === undefined || receipt.returnRequestId === null || receipt.creditNoteId !== null || receipt.closedAt === null) return null;
    const requestId = receipt.returnRequestId;
    const [req] = await this.db.select().from(returnRequests).where(eq(returnRequests.id, requestId)).limit(1);
    if (req === undefined) return null;
    const lines = await this.db.select().from(returnReceiptLines).where(eq(returnReceiptLines.receiptId, receiptId));
    const received = lines.filter((l) => l.receivedQty > 0).map((l) => ({ productId: l.productId, quantity: l.receivedQty }));
    if (received.length === 0) {
      const done = await this.db.update(returnRequests).set({ status: 'declined', decidedBy: a.actorId, decidedAt: new Date(), decisionNote: 'No goods came back, so nothing was credited.', updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'awaiting_goods'))).returning({ id: returnRequests.id });
      return done.length === 0 ? null : { status: 'nothing_received', creditNoteNo: null, message: 'No goods came back, so nothing was credited.' };
    }
    // Claiming the request first means two people finishing the count together cannot credit it twice.
    const claimed = await this.db.update(returnRequests).set({ status: 'awaiting_approval', updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'awaiting_goods'))).returning({ id: returnRequests.id });
    if (claimed.length === 0) return null;
    const reason = CUSTOMER_RETURN_REASONS.find((r) => r.id === req.reasonCode);
    try {
      const outcome = await this.credits().issueForOrderGated({
        orderId: receipt.orderId,
        lines: received,
        reason: { code: reason?.credit ?? 'returned_goods', note: has(req.note) ? req.note : (reason?.label ?? req.reasonCode) },
        issuedBy: a.actorId,
        // The count itself put the good goods back in stock, so the credit note does not ask for them again.
        restock: false,
        returnRequestId: requestId,
        returnReceiptId: receiptId,
      });
      if (outcome.status === 'pending_approval') return { status: 'pending_approval', creditNoteNo: null, message: outcome.message };
      await this.db.transaction(async (tx) => await this.settle(tx, requestId, { approvedBy: a.actorId, creditNoteId: outcome.creditNote.id, receiptId }));
      await this.decisions?.record({ companyId: a.companyId, subject: { type: 'return_request', id: requestId }, action: 'return_request.credited_after_count', actor: { type: 'user', id: a.actorId }, to: 'approved', inputs: { creditNote: outcome.creditNote.creditNoteNo, receipt: receipt.number } }).catch(() => undefined);
      const owed = await owedBackForNotes(this.db, [outcome.creditNote.id]).catch(() => null);
      return { status: 'issued', creditNoteNo: outcome.creditNote.creditNoteNo, message: null, ...(owed === null ? {} : { owedBack: owed }) };
    } catch (error) {
      // The count stands; the credit can be tried again from the return.
      await this.db.update(returnRequests).set({ status: 'awaiting_goods', updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'awaiting_approval')));
      if (error instanceof CreditNoteError) {
        await this.decisions?.record({ companyId: a.companyId, subject: { type: 'return_request', id: requestId }, action: 'return_request.credit_failed', actor: { type: 'user', id: a.actorId }, inputs: { reason: error.message.slice(0, 200) } }).catch(() => undefined);
        return { status: 'failed', creditNoteNo: null, message: error.message };
      }
      throw error;
    }
  }

  /**
   * Staff start a return for the customer. It is the same request a customer would make, accepted at once: the credit note goes through
   * the credit-note approval, so a workflow can hold it and the request then waits for it.
   */
  async startForStaff(companyId: string, staffId: string, input: { orderId: string; lines: RequestedLine[]; reason: unknown; note: string }): Promise<{ id: string; status: 'issued' | 'pending_approval' | 'awaiting_goods'; creditNoteNo: string | null; message: string | null; owedBack?: string }> {
    const made = await this.create(companyId, staffId, input, 'staff');
    try {
      return { id: made.id, ...(await this.approve(companyId, staffId, made.id)) };
    } catch (error) {
      // A return that could not be accepted is not left waiting for a decision nobody will make.
      await this.db.update(returnRequests).set({ status: 'cancelled', updatedAt: new Date() }).where(and(eq(returnRequests.id, made.id), eq(returnRequests.status, 'requested')));
      throw error;
    }
  }

  /** The approver gave the credit note: the request is accepted, and keeps the credit note it produced. Runs in the approver's transaction. */
  async settle(tx: Tx, requestId: string, by: { approvedBy: string; creditNoteId: string; receiptId?: string }): Promise<void> {
    await tx.update(returnRequests).set({ status: 'approved', decidedBy: by.approvedBy, decidedAt: new Date(), creditNoteId: by.creditNoteId, updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), inArray(returnRequests.status, ['requested', 'awaiting_goods', 'awaiting_approval'])));
    // The goods already counted in belong to the credit note that was just issued for them.
    if (by.receiptId !== undefined) await tx.update(returnReceipts).set({ creditNoteId: by.creditNoteId }).where(and(eq(returnReceipts.id, by.receiptId), sql`${returnReceipts.creditNoteId} IS NULL`));
  }

  /** The approval ended without a credit note: refused, the request is declined and says so; taken back, it waits for a decision again. */
  async unsettle(tx: Tx, requestId: string, how: 'rejected' | 'canceled'): Promise<void> {
    const now = new Date();
    if (how === 'rejected') {
      await tx.update(returnRequests).set({ status: 'declined', decidedBy: 'approvals', decidedAt: now, decisionNote: 'The credit for this return was not approved.', updatedAt: now }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'awaiting_approval')));
    } else {
      const [receipt] = await tx.select({ id: returnReceipts.id }).from(returnReceipts).where(eq(returnReceipts.returnRequestId, requestId)).limit(1);
      // A return whose goods were counted waits for its credit again; one that was only accepted waits for a decision.
      await tx.update(returnRequests).set(receipt === undefined ? { status: 'requested', decidedBy: null, decidedAt: null, updatedAt: now } : { status: 'awaiting_goods', updatedAt: now }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'awaiting_approval')));
    }
  }

  async decline(companyId: string, actorId: string, requestId: string, why: string): Promise<void> {
    const text = why.trim();
    if (text === '') throw new ReturnRequestError('INVALID', 'Say why the request is declined: the customer will read it.');
    const done = await this.db
      .update(returnRequests)
      .set({ status: 'declined', decidedBy: actorId, decidedAt: new Date(), decisionNote: text.slice(0, 500), updatedAt: new Date() })
      .where(and(eq(returnRequests.id, requestId), eq(returnRequests.companyId, companyId), inArray(returnRequests.status, ['requested'])))
      .returning({ id: returnRequests.id });
    if (done.length === 0) throw new ReturnRequestError('NOT_WAITING', 'This request is not waiting any more.');
    await this.decisions?.record({ companyId, subject: { type: 'return_request', id: requestId }, action: 'return_request.declined', actor: { type: 'user', id: actorId }, from: 'requested', to: 'declined', inputs: { reason: text.slice(0, 200) } }).catch(() => undefined);
  }
}

