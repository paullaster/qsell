import { baseUnitCodes } from '@/server/domains/units/product-units';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { orders, returnRequests } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { CUSTOMER_RETURN_REASONS, requestProblem, type RequestedLine } from '@/lib/returns/return-request';
import { CreditNoteError, type CreditNoteService } from '@/server/domains/credit-notes/service';
import type { DecisionLog } from '@/server/kernel/decision-log/service';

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
  decisionNote: string | null;
  creditNoteNo: string | null;
}

const ORDER_STATES_THAT_MAY_RETURN = ['delivered', 'completed', 'shipped', 'paid', 'processing', 'confirmed'];

/**
 * A customer's request to send goods back. The customer asks from their own order page, for what is still returnable on it; the shop accepts
 * (a credit note is issued with the goods expected back, so the goods-in and refund follow the usual steps) or declines with a reason.
 */
export class ReturnRequestService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly credits: () => CreditNoteService,
    private readonly decisions?: DecisionLog,
  ) {}

  /** What a customer may ask to send back from this order now, and the requests already made on it. Null when the order cannot be returned at all. */
  async formFor(orderId: string): Promise<{ eligible: boolean; why: string | null; lines: { productId: string; description: string; remaining: number; unitPrice: number; unit: string }[]; requests: ReturnRequestRow[] }> {
    const requests = await this.ofOrder(orderId);
    const [order] = await this.db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).limit(1);
    if (order === undefined) return { eligible: false, why: 'This order was not found.', lines: [], requests };
    if (!ORDER_STATES_THAT_MAY_RETURN.includes(order.status)) return { eligible: false, why: 'Goods can be sent back once the order is on its way to you.', lines: [], requests };
    const view = await this.credits().creditableForOrder(orderId);
    if (!view.hasTaxInvoice) return { eligible: false, why: 'This order has no invoice yet.', lines: [], requests };
    const units = await baseUnitCodes(this.db, view.lines.map((l) => l.productId));
    const lines = view.lines.filter((l) => l.remainingQuantity > 0).map((l) => ({ productId: l.productId, description: l.description, remaining: l.remainingQuantity, unitPrice: l.unitPrice, unit: l.unit?.code ?? units.get(l.productId) ?? '' }));
    if (lines.length === 0) return { eligible: false, why: 'Everything on this order has already been returned.', lines: [], requests };
    if (requests.some((r) => r.status === 'requested')) return { eligible: false, why: 'Your request is with the shop. You can withdraw it below.', lines, requests };
    return { eligible: true, why: null, lines, requests };
  }

  async create(companyId: string, userId: string, input: { orderId: string; lines: RequestedLine[]; reason: unknown; note: string }): Promise<{ id: string }> {
    const form = await this.formFor(input.orderId);
    if (!form.eligible) throw new ReturnRequestError('NOT_ELIGIBLE', form.why ?? 'This order cannot be returned.');
    const note = input.note.trim();
    const problem = requestProblem(input.lines, new Map(form.lines.map((l) => [l.productId, l.remaining])), input.reason, note);
    if (problem !== null) throw new ReturnRequestError('INVALID', problem);
    try {
      const [made] = await this.db
        .insert(returnRequests)
        .values({ companyId, orderId: input.orderId, requestedBy: userId, lines: input.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })), reasonCode: String(input.reason), note: trimToNull(note) })
        .returning({ id: returnRequests.id });
      if (made === undefined) throw new ReturnRequestError('INVALID', 'The request could not be saved.');
      await this.decisions?.record({ companyId, subject: { type: 'return_request', id: made.id }, action: 'return_request.created', actor: { type: 'user', id: userId }, to: 'requested', inputs: { orderId: input.orderId, reason: String(input.reason) } }).catch(() => undefined);
      return { id: made.id };
    } catch (error) {
      if (error instanceof ReturnRequestError) throw error;
      if (String((error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code) === '23505') throw new ReturnRequestError('NOT_ELIGIBLE', 'Your request is with the shop. You can withdraw it first.');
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
    const found = await this.db.execute<{ id: string; order_id: string; order_number: string; customer_name: string | null; at: string; lines: { productId: string; quantity: number }[]; reason_code: string; note: string | null; status: string; decision_note: string | null; credit_note_no: string | null }>(sql`
      SELECT rr.id::text AS id, rr.order_id, o.order_number, (SELECT d.customer_name FROM invoice_documents d WHERE d.order_id = rr.order_id AND d.customer_name <> '' LIMIT 1) AS customer_name,
             rr.created_at::text AS at, rr.lines, rr.reason_code, rr.note, rr.status, rr.decision_note, cn.credit_note_no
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
    return [...found].map((r) => ({ id: r.id, orderId: r.order_id, orderNumber: r.order_number, customerName: r.customer_name ?? '', at: r.at, lines: r.lines.map((l) => ({ productId: l.productId, description: names.get(`${r.order_id}:${l.productId}`) ?? names.get(l.productId) ?? 'An item', quantity: l.quantity, unit: units.get(l.productId) ?? '' })), reasonCode: r.reason_code, note: r.note, status: r.status, decisionNote: r.decision_note, creditNoteNo: r.credit_note_no }));
  }

  /** The shop accepts: the credit note is issued with the goods expected back. A credit that needs an approver waits for one, and the request says so. */
  async approve(companyId: string, actorId: string, requestId: string): Promise<{ status: 'issued' | 'pending_approval'; creditNoteNo: string | null; message: string | null }> {
    const [req] = await this.db.select().from(returnRequests).where(and(eq(returnRequests.id, requestId), eq(returnRequests.companyId, companyId))).limit(1);
    if (req === undefined) throw new ReturnRequestError('NOT_FOUND', 'That request could not be found.');
    if (req.status !== 'requested') throw new ReturnRequestError('NOT_WAITING', 'This request has been decided already.');
    const reason = CUSTOMER_RETURN_REASONS.find((r) => r.id === req.reasonCode);
    try {
      const outcome = await this.credits().issueForOrderGated({
        orderId: req.orderId,
        lines: req.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        reason: { code: reason?.credit ?? 'returned_goods', note: has(req.note) ? req.note : (reason?.label ?? req.reasonCode) },
        issuedBy: actorId,
        restock: true,
      });
      if (outcome.status === 'pending_approval') return { status: 'pending_approval', creditNoteNo: null, message: outcome.message };
      await this.db.update(returnRequests).set({ status: 'approved', decidedBy: actorId, decidedAt: new Date(), creditNoteId: outcome.creditNote.id, updatedAt: new Date() }).where(and(eq(returnRequests.id, requestId), eq(returnRequests.status, 'requested')));
      await this.decisions?.record({ companyId, subject: { type: 'return_request', id: requestId }, action: 'return_request.approved', actor: { type: 'user', id: actorId }, from: 'requested', to: 'approved', inputs: { creditNote: outcome.creditNote.creditNoteNo } }).catch(() => undefined);
      return { status: 'issued', creditNoteNo: outcome.creditNote.creditNoteNo, message: null };
    } catch (error) {
      if (error instanceof CreditNoteError) throw new ReturnRequestError('INVALID', error.message);
      throw error;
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

