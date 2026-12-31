import { quantityFits, roundQty } from '@/lib/decimal';
import { moneyWords } from '@/lib/money-words';
import { creditInBase, soldByProduct, type CreditAsk, type SoldItem, type SoldProduct, type SoldUnit } from '@/lib/credit-units';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  creditNoteLines,
  creditNotes,
  customers,
  branches,
  inventoryMovements,
  invoiceDocuments,
  orderBillingLines,
  orderBillings,
  orderDeliveries,
  orderItems,
  orders,
  products,
  unitsOfMeasure,
  type CreditNoteLineRow,
  type CreditNoteRow,
} from '@/server/db/drizzle/schema';
import type { Tx } from '@/server/domains/inventory/service';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { afterCommit } from '@/server/kernel/after-commit';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import type { DocumentSigningService } from '@/server/domains/kra/signing/service';
import { CREDIT_NOTE_REASONS, type CreditNoteReason } from './reasons';
import { isSigningModule, type SigningModule } from '@/server/domains/kra/signing/types';

import { has, trimToNull } from '@/lib/values';
import { returnableQuantity } from '@/lib/fulfilment';
import { OrderStages } from '@/server/domains/orders/stages';
import { invoicedLayout } from '@/server/domains/delivery/invoice-plan';
import { deliveryCreditTarget, goodsInvoiceTotal, isDeliveryLine, type DeliveryCreditTarget } from '@/lib/delivery-credit';

export { CREDIT_NOTE_REASONS, type CreditNoteReason };

export class CreditNoteError extends Error {
  constructor(
    readonly code:
      | 'NOT_A_TAX_INVOICE'
      | 'NO_LINES'
      | 'INVALID_LINE'
      | 'INVALID_REASON'
      | 'OVER_CREDIT'
      | 'NOT_FOUND'
      | 'NO_TAX_INVOICE'
      | 'RESTOCK_NOT_APPLICABLE',
    message: string,
  ) {
    super(message);
    this.name = 'CreditNoteError';
  }
}

/** A line of the original invoice as it was sold. */
export type SoldLine = SoldItem;

export interface IssueCreditNoteInput {
  companyId: string;
  /** The branch the original invoice was issued from. */
  branchId: string | null;
  module: SigningModule;
  /** The record the credit note belongs to, e.g. the order. */
  source: { kind: string; id: string; ref: string };
  original: {
    /** Signing-log key of the tax invoice, e.g. "order:ord_1:tax_invoice". */
    documentKey: string;
    currency: string;
    totalAmount: number;
    soldLines: SoldLine[];
  };
  lines: CreditAsk[];
  reason: { code: CreditNoteReason; note?: string };
  issuedBy: string;
  /**
   * The module's own business effects (restock, ledger, refund…). Runs in the same database
   * transaction as the credit note: if it throws, no credit note is created. Signing is
   * different — it happens afterwards and can never undo or block any of this.
   */
  effects?: (tx: Tx, creditNote: CreditNoteRow, lines: CreditNoteLineRow[]) => Promise<void>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const plain = (n: string): string => n.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/**
 * The one place a credit note is created, whatever module the sale came from. It validates
 * the credit against the original invoice, records it with the module's side effects in one
 * transaction, and then hands it to the signing service, which decides and signs under the
 * credit note policy. A signing failure never affects the credit note or its effects.
 */
export class CreditNoteService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly signing: DocumentSigningService,
    private readonly numbering: NumberSeriesService,
  ) {}

  /**
   * Pass `outer` to issue inside a transaction you already hold (an approval releasing it): the
   * credit note then commits or rolls back with it, and signing is queued for after that commit.
   */
  async issue(input: IssueCreditNoteInput, outer?: Tx): Promise<CreditNoteRow> {
    this.validateShape(input);
    const body = async (tx: Tx) => {
      // One credit at a time per original invoice, so the over-credit check cannot race.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.original.documentKey}))`);

      const previous = await tx
        .select({
          productId: creditNoteLines.productId,
          quantity: creditNoteLines.quantity,
          amount: creditNoteLines.amount,
        })
        .from(creditNoteLines)
        .innerJoin(creditNotes, eq(creditNotes.id, creditNoteLines.creditNoteId))
        .where(eq(creditNotes.originalDocumentKey, input.original.documentKey));
      const lines = this.priceLines(input, previous);
      const total = round2(lines.reduce((sum, l) => sum + l.amount, 0));
      const creditedBefore = round2(previous.reduce((sum, p) => sum + Number(p.amount), 0));
      if (total + creditedBefore > input.original.totalAmount + 0.005) {
        throw new CreditNoteError(
          'OVER_CREDIT',
          `This would credit ${(total + creditedBefore).toFixed(2)} against an invoice of ${input.original.totalAmount.toFixed(2)}.`,
        );
      }

      // Numbered by the credit note series inside this same transaction (it is a fiscal document,
      // so the series is gap-free): if anything below fails, the number is given back.
      const creditNoteId = randomUUID();
      const { number: creditNoteNo } = await this.numbering.assign(
        'credit_note',
        {
          companyId: input.companyId,
          branchId: input.branchId,
          date: businessDate(),
          document: { kind: 'credit_note', id: creditNoteId },
          actor: { type: 'user', id: input.issuedBy },
        },
        tx,
      );
      const [cn] = await tx
        .insert(creditNotes)
        .values({
          id: creditNoteId,
          companyId: input.companyId,
          branchId: input.branchId,
          module: input.module,
          sourceKind: input.source.kind,
          sourceId: input.source.id,
          sourceRef: input.source.ref,
          creditNoteNo,
          originalDocumentKey: input.original.documentKey,
          reasonCode: input.reason.code,
          reasonNote: trimToNull(input.reason.note),
          currency: input.original.currency,
          totalAmount: total.toFixed(2),
          issuedBy: input.issuedBy,
        })
        .returning();
      const lineRows = await tx
        .insert(creditNoteLines)
        .values(
          lines.map((l) => ({
            creditNoteId: cn.id,
            productId: l.productId,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice.toFixed(2),
            amount: l.amount.toFixed(2),
            unitId: l.unit?.id ?? null,
            unitCode: l.unit?.code ?? null,
            qtyPerUnit: l.unit?.qtyPerUnit ?? null,
            enteredQuantity: l.entered,
          })),
        )
        .returning();
      await input.effects?.(tx, cn, lineRows);
      return cn;
    };

    // After commit: sign in the background. Whatever happens there, the credit note stands.
    const sign = (id: string) =>
      void this.signing
        .processCreditNote(id)
        .catch((error: unknown) => console.error('[credit-note] signing hook failed', error));

    if (outer) {
      const created = await body(outer);
      afterCommit(outer, () => sign(created.id));
      return created;
    }
    const created = await this.db.transaction(body);
    sign(created.id);
    return created;
  }

  /** Retries signing, e.g. after a gateway outage or a fixed configuration. */
  async retrySigning(creditNoteId: string) {
    const [cn] = await this.db
      .select()
      .from(creditNotes)
      .where(eq(creditNotes.id, creditNoteId))
      .limit(1);
    if (!cn) throw new CreditNoteError('NOT_FOUND', 'Credit note not found.');
    return await this.signing.processCreditNote(cn.id);
  }

  /** A credit note with its lines and the customer it is for, to print; null when it is not this company's. */
  async forPrint(companyId: string, id: string): Promise<{ note: CreditNoteRow; lines: CreditNoteLineRow[]; customer: string; phone: string } | null> {
    const [note] = await this.db.select().from(creditNotes).where(and(eq(creditNotes.id, id), eq(creditNotes.companyId, companyId)));
    if (note === undefined) return null;
    const lines = await this.db.select().from(creditNoteLines).where(eq(creditNoteLines.creditNoteId, note.id));
    const [order] = note.sourceKind === 'order' ? await this.db.select({ name: orders.customerName, phone: orders.customerPhone }).from(orders).where(eq(orders.id, note.sourceId)) : [];
    return { note, lines, customer: order?.name ?? '', phone: order?.phone ?? '' };
  }

  async listForSource(kind: string, id: string): Promise<CreditNoteRow[]> {
    return await this.db
      .select()
      .from(creditNotes)
      .where(and(eq(creditNotes.sourceKind, kind), eq(creditNotes.sourceId, id)))
      .orderBy(creditNotes.createdAt);
  }

  // ── order adapter ─────────────────────────────────────────────────────────

  /**
   * What can still be credited on an order's tax invoice, for the issue screen. Restock is
   * offered only if stock was actually taken for the order (it was fulfilled): otherwise the
   * units are still reserved, and adding them back would count them twice.
   */
  async creditableForOrder(orderId: string, billingId?: string): Promise<{
    hasTaxInvoice: boolean;
    currency: string;
    invoiceTotal: number;
    creditedTotal: number;
    canRestock: boolean;
    /** Delivery billed on its own invoice: it is credited apart from the goods, against that invoice. */
    deliveryInvoice: { description: string; amount: number; credited: number; remaining: number } | null;
    lines: {
      productId: string;
      description: string;
      unitPrice: number;
      soldQuantity: number;
      creditedQuantity: number;
      remainingQuantity: number;
      remainingAmount: number;
      /** Taken out of stock for this order so far: issued, delivered or collected. */
      issuedQuantity: number;
      /** What can still come back: gone out, not yet credited. */
      returnableQuantity: number;
      unit: SoldUnit | null;
      baseUnitName: string;
      baseDecimals: number;
    }[];
  }> {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new CreditNoteError('NOT_FOUND', `Order ${orderId} not found.`);
    const [taxInvoice] = await this.db
      .select({ id: invoiceDocuments.id })
      .from(invoiceDocuments)
      .where(
        and(
          eq(invoiceDocuments.orderId, order.id),
          eq(invoiceDocuments.documentType, 'tax_invoice'),
        ),
      )
      .limit(1);
    const basis = await this.basisOf(order.id, billingId);
    const target = basis.target;
    const sold = basis.sold;
    const credited = await this.db
      .select({
        productId: creditNoteLines.productId,
        quantity: creditNoteLines.quantity,
        amount: creditNoteLines.amount,
      })
      .from(creditNoteLines)
      .innerJoin(creditNotes, eq(creditNotes.id, creditNoteLines.creditNoteId))
      .where(eq(creditNotes.originalDocumentKey, basis.documentKey));
    const issued = await this.issuedByProduct(order.id, order.status, order.deliveredAt ?? order.shippedAt);
    return {
      hasTaxInvoice: billingId === undefined ? Boolean(taxInvoice) : true,
      currency: order.currency,
      invoiceTotal: basis.total ?? goodsInvoiceTotal(Number(order.totalAmount), target),
      creditedTotal: round2(credited.reduce((s, c) => s + Number(c.amount), 0)),
      canRestock: await this.stockWasTaken(order.id),
      deliveryInvoice: await this.deliveryInvoiceCredit(order.id, target),
      lines: sold.map((i) => {
        const mine = credited.filter((c) => c.productId === i.productId);
        const creditedQuantity = roundQty(mine.reduce((s, c) => s + c.quantity, 0));
        const issuedQuantity = issued === 'all' ? i.quantity : (issued.get(i.productId) ?? 0);
        return {
          productId: i.productId,
          description: i.description,
          unitPrice: i.unitPrice,
          soldQuantity: i.quantity,
          creditedQuantity,
          remainingQuantity: roundQty(i.quantity - creditedQuantity),
          remainingAmount: round2(i.amount - mine.reduce((s, c) => s + Number(c.amount), 0)),
          issuedQuantity,
          returnableQuantity: returnableQuantity({ productId: i.productId, sold: i.quantity, issued: issuedQuantity, credited: creditedQuantity }),
          /** The unit it was sold in (credit can be given in it), or null when sold in the base unit. */
          unit: i.unit ?? null,
          baseUnitName: i.baseUnitName ?? '',
          baseDecimals: i.baseDecimals ?? 3,
        };
      }),
    };
  }

  /** The order's lines per product, each with the unit it was sold in and what its base unit allows. */
  private async soldLinesOf(orderId: string, target: DeliveryCreditTarget | null): Promise<SoldProduct[]> {
    const rows = await this.db
      .select({
        item: orderItems,
        baseUnitId: unitsOfMeasure.id,
        baseUnitName: unitsOfMeasure.name,
        baseDecimals: unitsOfMeasure.decimals,
      })
      .from(orderItems)
      .leftJoin(products, eq(products.id, orderItems.productId))
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
      .where(eq(orderItems.orderId, orderId));
    const delivery: SoldItem[] =
      target?.mode === 'with_goods'
        ? [{ productId: target.productId, description: target.description, quantity: 1, unitPrice: target.gross, amount: target.gross, unit: null, baseDecimals: 0, baseUnitName: 'delivery' }]
        : [];
    return soldByProduct([
      ...delivery,
      ...rows.map(({ item: i, baseUnitId, baseUnitName, baseDecimals }): SoldItem => {
        const unit: SoldUnit | null =
          has(i.unitId) && has(i.unitCode) && has(i.qtyPerUnit)
            ? { id: i.unitId, code: i.unitCode, qtyPerUnit: plain(i.qtyPerUnit) }
            : null;
        return {
          productId: i.productId,
          description: i.productName,
          quantity: i.quantity,
          unitPrice: Number(i.unitPrice),
          amount: Number(i.totalPrice),
          unit,
          baseUnitId: baseUnitId ?? undefined,
          baseUnitName: baseUnitName ?? undefined,
          baseDecimals: baseDecimals ?? undefined,
        };
      }),
    ]);
  }

  /**
   * What a credit note is raised against: the order's one tax invoice, or (for an order invoiced in parts) one of its part invoices.
   * An order invoiced in parts has no whole invoice to credit, so asking for it is refused in words.
   */
  private async basisOf(orderId: string, billingId?: string): Promise<{ documentKey: string; sold: SoldProduct[]; target: DeliveryCreditTarget | null; total: number | null }> {
    if (billingId === undefined) {
      const [part] = await this.db.select({ id: orderBillings.id }).from(orderBillings).where(eq(orderBillings.orderId, orderId)).limit(1);
      if (part !== undefined) throw new CreditNoteError('NO_TAX_INVOICE', 'This order was invoiced in parts: choose the part invoice to credit.');
      const target = await this.deliveryTarget(orderId);
      return { documentKey: `order:${orderId}:tax_invoice`, sold: await this.soldLinesOf(orderId, target), target, total: null };
    }
    const [billing] = await this.db.select().from(orderBillings).where(and(eq(orderBillings.id, billingId), eq(orderBillings.orderId, orderId))).limit(1);
    if (billing === undefined) throw new CreditNoteError('NOT_FOUND', 'That part invoice does not belong to this order.');
    const rows = await this.db
      .select({ line: orderBillingLines, item: orderItems, baseUnitId: unitsOfMeasure.id, baseUnitName: unitsOfMeasure.name, baseDecimals: unitsOfMeasure.decimals })
      .from(orderBillingLines)
      .innerJoin(orderItems, eq(orderItems.id, orderBillingLines.orderItemId))
      .leftJoin(products, eq(products.id, orderItems.productId))
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
      .where(eq(orderBillingLines.billingId, billingId));
    const sold = soldByProduct(
      rows.map(({ line, item: i, baseUnitId, baseUnitName, baseDecimals }): SoldItem => {
        const unit: SoldUnit | null = has(i.unitId) && has(i.unitCode) && has(i.qtyPerUnit) ? { id: i.unitId, code: i.unitCode, qtyPerUnit: plain(i.qtyPerUnit) } : null;
        return { productId: line.productId, description: line.description, quantity: line.quantity, unitPrice: Number(i.unitPrice), amount: Number(line.amount), unit, baseUnitId: baseUnitId ?? undefined, baseUnitName: baseUnitName ?? undefined, baseDecimals: baseDecimals ?? undefined };
      }),
    );
    return { documentKey: `order_billing:${billingId}:tax_invoice`, sold, target: null, total: Number(billing.totalAmount) };
  }

  /** What of the order's delivery a credit note can reverse, from how its tax invoice was actually issued. */
  private async deliveryTarget(orderId: string): Promise<DeliveryCreditTarget | null> {
    const [layout, [delivery]] = await Promise.all([
      invoicedLayout(this.db, orderId),
      this.db.select().from(orderDeliveries).where(eq(orderDeliveries.orderId, orderId)),
    ]);
    return deliveryCreditTarget(
      layout,
      delivery === undefined ? null : { gross: Number(delivery.chargeAmount), net: Number(delivery.chargeNet), tax: Number(delivery.chargeTax) },
    );
  }

  /** Delivery on its own invoice: what it was, what has been credited against that invoice, what is left. */
  private async deliveryInvoiceCredit(
    orderId: string,
    target: DeliveryCreditTarget | null,
  ): Promise<{ description: string; amount: number; credited: number; remaining: number } | null> {
    if (target?.mode !== 'separate') return null;
    const [doc] = await this.db
      .select({ id: invoiceDocuments.id })
      .from(invoiceDocuments)
      .where(and(eq(invoiceDocuments.orderId, orderId), eq(invoiceDocuments.documentType, 'delivery_invoice')))
      .limit(1);
    if (doc === undefined) return null;
    const rows = await this.db
      .select({ amount: creditNoteLines.amount })
      .from(creditNoteLines)
      .innerJoin(creditNotes, eq(creditNotes.id, creditNoteLines.creditNoteId))
      .where(eq(creditNotes.originalDocumentKey, `order_delivery:${orderId}:tax_invoice`));
    const credited = round2(rows.reduce((n, r) => n + Number(r.amount), 0));
    return { description: target.description, amount: target.gross, credited, remaining: round2(target.gross - credited) };
  }

  /**
   * What has left for this order, per product: stock taken out when it was issued, delivered or collected. An order that is already
   * shipped or delivered but has no stock movement of its own (made before stock was followed, or issued by hand) counts as wholly out:
   * the goods are with the customer whatever the stock record says.
   */
  async issuedByProduct(orderId: string, status: string, leftAt: Date | null): Promise<Map<string, number> | 'all'> {
    const rows = await this.db
      .select({ productId: inventoryMovements.productId, out: sql<number>`COALESCE(-SUM(${inventoryMovements.changeAmount}), 0)::float8` })
      .from(inventoryMovements)
      .where(and(eq(inventoryMovements.referenceId, orderId), eq(inventoryMovements.changeType, 'order_fulfillment')))
      .groupBy(inventoryMovements.productId);
    if (rows.length === 0) return leftAt !== null || ['shipped', 'delivered', 'completed'].includes(status) ? 'all' : new Map();
    return new Map(rows.map((r) => [r.productId, roundQty(r.out)]));
  }

  /** Goods can only come back if they went out: each line asked for is held to what left the store for it and has not been credited. */
  private async assertGoodsWentOut(order: { id: string; status: string; deliveredAt: Date | null }, sold: SoldProduct[], lines: CreditAsk[], billingId?: string): Promise<void> {
    const view = await this.creditableForOrder(order.id, billingId);
    if (!view.lines.some((l) => l.issuedQuantity > 0)) {
      throw new CreditNoteError('RESTOCK_NOT_APPLICABLE', 'Nothing on this order has left the store yet, so nothing can come back. Cancel the order instead.');
    }
    for (const l of lines) {
      const line = view.lines.find((x) => x.productId === l.productId);
      const product = sold.find((x) => x.productId === l.productId);
      if (line === undefined || product === undefined) continue;
      const given = creditInBase(product, l);
      if (!given.ok) continue;
      if (given.value.base > line.returnableQuantity) {
        throw new CreditNoteError(
          'RESTOCK_NOT_APPLICABLE',
          line.returnableQuantity <= 0
            ? `${line.description}: none of it has left the store, or all of it has been credited already.`
            : `${line.description}: only ${line.returnableQuantity} went out and can still come back, you asked for ${given.value.base}.`,
        );
      }
    }
  }

  /** True once the order's reservation was settled as a fulfilment, i.e. stock really left. */
  private async stockWasTaken(orderId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: inventoryMovements.id })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.referenceId, orderId),
          eq(inventoryMovements.changeType, 'order_fulfillment'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Credit note against an order's tax invoice. Business effect implemented here: optional
   * restock of the credited units. Ledger reversal and refunds are not done by this
   * adapter; they need accounting rules that have not been defined.
   */
  async issueForOrder(
    input: {
      orderId: string;
      lines: CreditAsk[];
      reason: { code: CreditNoteReason; note?: string };
      issuedBy: string;
      /** Put the credited units back into stock. */
      restock?: boolean;
      /** The goods come back but are not fit to sell: they are expected back, counted in as damaged and not put into stock. */
      damaged?: boolean;
      /** The part invoice credited, for an order invoiced in parts. */
      billingId?: string;
      /** The return request this credit note settles, when it came from one. It is kept by the approval, not used here. */
      returnRequestId?: string;
      /** The return receipt whose goods this credit note is for, when it follows their count. */
      returnReceiptId?: string;
    },
    outer?: Tx,
  ): Promise<CreditNoteRow> {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .limit(1);
    if (!order) throw new CreditNoteError('NOT_FOUND', `Order ${input.orderId} not found.`);
    const [taxInvoice] = await this.db
      .select({ id: invoiceDocuments.id })
      .from(invoiceDocuments)
      .where(
        and(
          eq(invoiceDocuments.orderId, order.id),
          eq(invoiceDocuments.documentType, 'tax_invoice'),
        ),
      )
      .limit(1);
    // An order invoiced in parts is credited against one of its part invoices; asking for the whole is refused first, in words.
    const basis = await this.basisOf(order.id, input.billingId);
    if (!taxInvoice && input.billingId === undefined) {
      throw new CreditNoteError(
        'NO_TAX_INVOICE',
        'A credit note needs a tax invoice. No tax invoice has been issued for this order.',
      );
    }
    if (input.restock === true || input.damaged === true) {
      await this.assertGoodsWentOut(order, basis.sold, input.lines, input.billingId);
    }
    const target = basis.target;
    const soldLines = basis.sold;

    return await this.issue(
      {
        companyId: await this.companyIdFor(order.tradeCustomerId, order.branchId),
        branchId: order.branchId,
        module: isSigningModule(order.salesModule) ? order.salesModule : 'ecommerce',
        source: { kind: 'order', id: order.id, ref: order.orderNumber },
        original: {
          documentKey: basis.documentKey,
          currency: order.currency,
          totalAmount: basis.total ?? goodsInvoiceTotal(Number(order.totalAmount), target),
          soldLines,
        },
        lines: input.lines,
        reason: input.reason,
        issuedBy: input.issuedBy,
        effects: async (tx, cn, lines) => {
          const { getContainer: container } = await import('@/server/di/container');
          // Delivery is a service: nothing comes back, and it earns no rebate or points. Only the goods lines do.
          const goods = lines.filter((l) => !isDeliveryLine(l.productId, target));
          // The goods are only *expected* back. Stock is added when a person confirms what arrived.
          if ((input.restock === true || input.damaged === true) && goods.length > 0) {
            await container().returns.requestIn(tx, { companyId: cn.companyId, creditNote: cn, lines: goods, orderId: order.id, requestedBy: input.issuedBy });
          }
          // The order's own history says a credit note was issued for it, and how much.
          await OrderStages.moveIn(tx, order.id, 'credit_note_issued', 'succeeded', {
            reasonCode: input.reason.code,
            message: `Credit note ${cn.creditNoteNo}`,
            ref: { type: 'credit_note', id: cn.id },
            detail: { by: input.issuedBy, amount: lines.reduce((n, l) => n + Number(l.amount), 0), goodsComingBack: input.restock === true || input.damaged === true },
          });
          // What the customer owes, and (once live) the books: in this same transaction.
          await container().finance.creditNoteAccounting.recordIn(tx, {
            creditNote: cn,
            orderId: order.id,
            grossCents: Math.round(lines.reduce((n, l) => n + Number(l.amount), 0) * 100),
            actorId: input.issuedBy,
          });
          // What was returned stops counting towards the customer's rebates and loyalty points.
          // A line's tax is not kept on the order, so its net is the order's net share of its gross. Delivery's own tax is kept with
          // its record, so it is taken out of the order's tax to get the tax on the goods.
          const goodsGross = Number(order.subtotal) + Number(order.tax) - (target === null ? 0 : target.tax);
          const netShare = goodsGross > 0 ? Number(order.subtotal) / goodsGross : 1;
          const goodsAmount = goods.reduce((n, l) => n + Number(l.amount), 0);
          const { getContainer } = await import('@/server/di/container');
          const { rebates, loyalty } = getContainer();
          await rebates.accrueCredit(
            tx,
            { companyId: cn.companyId, orderId: order.id, creditNoteId: cn.id },
            goods.map((l) => ({ productId: l.productId, net: Number(l.amount) * netShare })),
          );
          if (Number(order.subtotal) > 0 && goods.length > 0)
            await loyalty.clawbackCredit(tx, {
              orderId: order.id,
              creditNoteNo: cn.creditNoteNo,
              fraction: (goodsAmount * netShare) / Number(order.subtotal),
            });
        },
      },
      outer,
    );
  }

  /**
   * Credit note for the delivery service, when delivery was billed on an invoice of its own. It reverses that invoice in full (the
   * delivery is one line, once) and is signed against it. Nothing returns to stock and no rebate or points are involved.
   */
  async issueForDelivery(
    input: { orderId: string; reason: { code: CreditNoteReason; note?: string }; issuedBy: string },
    outer?: Tx,
  ): Promise<CreditNoteRow> {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
    if (!order) throw new CreditNoteError('NOT_FOUND', `Order ${input.orderId} not found.`);
    const target = await this.deliveryTarget(order.id);
    const view = await this.deliveryInvoiceCredit(order.id, target);
    if (target === null || view === null) {
      throw new CreditNoteError('NO_TAX_INVOICE', 'This order has no separate delivery invoice to credit. Delivery on the same invoice is credited as a line of that invoice.');
    }
    return await this.issue(
      {
        companyId: await this.companyIdFor(order.tradeCustomerId, order.branchId),
        branchId: order.branchId,
        module: isSigningModule(order.salesModule) ? order.salesModule : 'ecommerce',
        source: { kind: 'order', id: order.id, ref: order.orderNumber },
        original: {
          documentKey: `order_delivery:${order.id}:tax_invoice`,
          currency: order.currency,
          totalAmount: target.gross,
          soldLines: [{ productId: target.productId, description: target.description, quantity: 1, unitPrice: target.gross, amount: target.gross, unit: null, baseDecimals: 0, baseUnitName: 'delivery' }],
        },
        lines: [{ productId: target.productId, quantity: 1 }],
        reason: input.reason,
        issuedBy: input.issuedBy,
        effects: async (tx, cn, lines) => {
          const { getContainer } = await import('@/server/di/container');
          // What the customer owes, and (once live) the books, in this same transaction.
          await getContainer().finance.creditNoteAccounting.recordIn(tx, {
            creditNote: cn,
            orderId: order.id,
            grossCents: Math.round(lines.reduce((n, l) => n + Number(l.amount), 0) * 100),
            actorId: input.issuedBy,
          });
        },
      },
      outer,
    );
  }

  /** As `issueForOrderGated`, for the delivery invoice: the same approval workflow applies to it. */
  async issueForDeliveryGated(
    request: Parameters<CreditNoteService['issueForDelivery']>[0],
  ): Promise<{ status: 'issued'; creditNote: CreditNoteRow } | { status: 'pending_approval'; message: string }> {
    const { getContainer } = await import('@/server/di/container');
    const [order] = await this.db.select().from(orders).where(eq(orders.id, request.orderId)).limit(1);
    if (!order) throw new CreditNoteError('NOT_FOUND', `Order ${request.orderId} not found.`);
    const target = await this.deliveryTarget(order.id);
    const view = await this.deliveryInvoiceCredit(order.id, target);
    if (target === null || view === null) {
      throw new CreditNoteError('NO_TAX_INVOICE', 'This order has no separate delivery invoice to credit. Delivery on the same invoice is credited as a line of that invoice.');
    }
    const outcome = await getContainer().approvalGate.gate(
      {
        trigger: 'credit_note.requested',
        companyId: await this.companyIdFor(order.tradeCustomerId, order.branchId),
        branchId: order.branchId,
        requestedBy: request.issuedBy,
        amount: view.remaining,
        facts: { reasonCode: request.reason.code, isFullReturn: false },
        action: 'order_credit_note',
        payload: { orderId: request.orderId, delivery: true, reason: request.reason },
        summary: `Issue a credit note of ${moneyWords(view.remaining, order.currency)} for the delivery on order ${order.orderNumber} (${request.reason.code.replace(/_/g, ' ')}).`,
      },
      () => this.issueForDelivery(request),
    );
    if (outcome.parked) return { status: 'pending_approval', message: outcome.message };
    return { status: 'issued', creditNote: outcome.value };
  }

  /**
   * Issues the credit note, or parks it for approval when a workflow says a credit like this needs
   * one (it is then issued, in the approver's transaction, when the last approval is given). With
   * no workflow configured it is issued straight away, exactly as before.
   */
  async issueForOrderGated(
    request: Parameters<CreditNoteService['issueForOrder']>[0],
  ): Promise<
    | { status: 'issued'; creditNote: CreditNoteRow }
    | { status: 'pending_approval'; message: string }
  > {
    const { getContainer } = await import('@/server/di/container');
    const preview = await this.previewForOrder(request.orderId, request.lines, request.billingId);
    const outcome = await getContainer().approvalGate.gate(
      {
        trigger: 'credit_note.requested',
        companyId: preview.companyId,
        branchId: preview.branchId,
        requestedBy: request.issuedBy,
        amount: preview.amount,
        facts: { reasonCode: request.reason.code, isFullReturn: preview.isFullReturn },
        action: 'order_credit_note',
        payload: request,
        summary: `Issue a credit note of ${moneyWords(preview.amount, preview.currency)} against order ${preview.orderNumber} (${request.reason.code.replace(/_/g, ' ')}${request.restock === true ? ', returned to stock' : ''}).`,
      },
      () => this.issueForOrder(request),
    );
    if (outcome.parked) return { status: 'pending_approval', message: outcome.message };
    return { status: 'issued', creditNote: outcome.value };
  }

  /**
   * What an order credit would be worth and who it belongs to, for deciding whether it needs
   * approval. Reads only; the real credit is still checked in full when it is issued.
   */
  async previewForOrder(
    orderId: string,
    lines: CreditAsk[],
    billingId?: string,
  ): Promise<{
    companyId: string;
    branchId: string | null;
    orderNumber: string;
    amount: number;
    /** The currency the order, and so the credit, is in. */
    currency: string;
    isFullReturn: boolean;
  }> {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new CreditNoteError('NOT_FOUND', `Order ${orderId} not found.`);
    const basis = await this.basisOf(orderId, billingId);
    const [view, sold] = [await this.creditableForOrder(orderId, billingId), basis.sold];
    let amount = 0;
    for (const l of lines) {
      const line = view.lines.find((x) => x.productId === l.productId);
      const product = sold.find((x) => x.productId === l.productId);
      if (!line || !product) continue;
      // An invalid ask is refused when the credit is issued; here it simply is not counted.
      const given = creditInBase(product, l);
      if (!given.ok) continue;
      const qty = Math.min(given.value.base, line.remainingQuantity);
      amount += qty === line.remainingQuantity ? line.remainingAmount : round2(line.unitPrice * qty);
    }
    amount = round2(amount);
    return {
      companyId: await this.companyIdFor(order.tradeCustomerId, order.branchId),
      branchId: order.branchId,
      orderNumber: order.orderNumber,
      amount,
      currency: order.currency,
      isFullReturn:
        view.invoiceTotal > 0 && Math.abs(view.creditedTotal + amount - view.invoiceTotal) < 0.005,
    };
  }

  // ── internals ─────────────────────────────────────────────────────────────

  private validateShape(input: IssueCreditNoteInput): void {
    if (!input.original.documentKey.endsWith(':tax_invoice')) {
      throw new CreditNoteError(
        'NOT_A_TAX_INVOICE',
        'A credit note can only be raised against a tax invoice, never a proforma.',
      );
    }
    if (!CREDIT_NOTE_REASONS.includes(input.reason.code)) {
      throw new CreditNoteError('INVALID_REASON', 'Choose a valid reason for the credit note.');
    }
    if (input.lines.length === 0) {
      throw new CreditNoteError('NO_LINES', 'A credit note needs at least one line.');
    }
    const seen = new Set<string>();
    for (const l of input.lines) {
      if (!quantityFits(l.quantity, 3) || l.quantity <= 0) {
        throw new CreditNoteError(
          'INVALID_LINE',
          'Each quantity must be a number above zero with at most 3 decimals.',
        );
      }
      if (seen.has(l.productId)) {
        throw new CreditNoteError('INVALID_LINE', 'List each product once.');
      }
      seen.add(l.productId);
    }
  }

  /**
   * Prices each credited line at the original's price and checks it against what is still
   * creditable: per product, quantity and amount across all earlier credit notes.
   */
  private priceLines(
    input: IssueCreditNoteInput,
    previous: { productId: string; quantity: number; amount: string }[],
  ) {
    const soldProducts = soldByProduct(input.original.soldLines);
    return input.lines.map((l) => {
      const sold = soldProducts.find((s) => s.productId === l.productId);
      if (!sold) {
        throw new CreditNoteError('INVALID_LINE', 'That product is not on the original invoice.');
      }
      const given = creditInBase(sold, l);
      if (!given.ok) throw new CreditNoteError('INVALID_LINE', given.error);
      const quantity = given.value.base;
      const priorQty = roundQty(
        previous.filter((p) => p.productId === l.productId).reduce((n, p) => n + p.quantity, 0),
      );
      const priorAmount = previous
        .filter((p) => p.productId === l.productId)
        .reduce((n, p) => n + Number(p.amount), 0);
      if (roundQty(priorQty + quantity) > sold.quantity) {
        throw new CreditNoteError(
          'OVER_CREDIT',
          `${sold.description}: ${sold.quantity} sold, ${priorQty} already credited, cannot credit ${quantity} more.`,
        );
      }
      // The final unit takes whatever is left, so rounding never leaves cents uncredited.
      const amount =
        roundQty(priorQty + quantity) === sold.quantity
          ? round2(sold.amount - priorAmount)
          : round2(sold.unitPrice * quantity);
      return {
        productId: l.productId,
        description: sold.description,
        quantity,
        unitPrice: sold.unitPrice,
        amount,
        unit: given.value.unit,
        entered: given.value.entered,
      };
    });
  }

  private async companyIdFor(
    tradeCustomerId: string | null,
    branchId: string | null,
  ): Promise<string> {
    if (has(tradeCustomerId)) {
      const [row] = await this.db
        .select({ id: customers.companyId })
        .from(customers)
        .where(eq(customers.id, tradeCustomerId))
        .limit(1);
      if (row) return row.id;
    }
    if (has(branchId)) {
      const [row] = await this.db
        .select({ id: branches.companyId })
        .from(branches)
        .where(eq(branches.id, branchId))
        .limit(1);
      if (row) return row.id;
    }
    throw new CreditNoteError('NOT_FOUND', 'Cannot tell which company this order belongs to.');
  }
}
