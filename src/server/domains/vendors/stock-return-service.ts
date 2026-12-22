import type { VendorNotifier } from './notifier';
import { consumeStep, gateStep } from '@/server/domains/controls/step-approval';
import { isRelaxed } from '@/server/domains/controls/controls';
import { baseUnitCodes } from '@/server/domains/units/product-units';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { products, users, vendorStockReturnLines, vendorStockReturns, vendors } from '@/server/db/drizzle/schema';
import { has, trimToNull } from '@/lib/values';
import { checkReturnHeader, stockReturnLinesProblem, type StockReturnForm, type StockReturnLineForm } from '@/lib/purchase-return';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';
import type { applyStockDelta as applyStockDeltaFn } from '@/server/domains/inventory/service';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
type ApplyStockDelta = typeof applyStockDeltaFn;

/**
 * Stock sent back to a vendor that did not come in on a goods note here: opening stock, stock found at a count, goods taken in before the
 * system. It follows the same rules as a return against a goods note: another person than the writer posts it, a posted return is never
 * changed, and posting takes the stock out (the books treat it as stock leaving, and the vendor's credit note settles the money).
 */
export class StockReturnService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly notify?: VendorNotifier,
  ) {}

  private async lock(tx: Tx, companyId: string, id: string) {
    const [r] = await tx.select().from(vendorStockReturns).where(and(eq(vendorStockReturns.companyId, companyId), eq(vendorStockReturns.id, id))).for('update');
    if (r === undefined) throw new FinanceError('NOT_FOUND', 'That return does not exist.');
    return r;
  }

  async saveDraft(ctx: FinanceContext, id: string | null, form: StockReturnForm, lines: StockReturnLineForm[], today: string = businessDate()): Promise<{ id: string }> {
    const first = Object.values(checkReturnHeader(form, today))[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    const bad = stockReturnLinesProblem(lines);
    if (bad !== null) throw new FinanceError('INVALID', bad);
    return await this.db.transaction(async (tx) => {
      const [vendor] = await tx.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.companyId, ctx.companyId), eq(vendors.id, form.vendorId)));
      if (vendor === undefined) throw new FinanceError('NOT_FOUND', 'Choose the vendor the stock goes back to.');
      const found = await tx.select({ id: products.id, kind: products.inventoryKind }).from(products).where(inArray(products.id, lines.map((l) => l.productId)));
      for (const l of lines) {
        const p = found.find((x) => x.id === l.productId);
        if (p === undefined) throw new FinanceError('NOT_FOUND', 'One of the products does not exist.');
        if (p.kind !== 'inventory') throw new FinanceError('INVALID', 'Only stock items can go back to a vendor.');
      }
      const values = { vendorId: form.vendorId, returnDate: form.returnDate, reason: form.reason, vendorReference: trimToNull(form.vendorReference), notes: trimToNull(form.notes), updatedAt: new Date() };
      let returnId = id;
      if (id === null) {
        const [made] = await tx.insert(vendorStockReturns).values({ companyId: ctx.companyId, createdBy: ctx.actor.id, ...values }).returning({ id: vendorStockReturns.id });
        returnId = made?.id ?? null;
      } else {
        const r = await this.lock(tx, ctx.companyId, id);
        if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be changed.');
        await tx.update(vendorStockReturns).set(values).where(eq(vendorStockReturns.id, id));
        await tx.delete(vendorStockReturnLines).where(eq(vendorStockReturnLines.returnId, id));
      }
      if (returnId === null) throw new FinanceError('FAILED', 'The return could not be saved.');
      await tx.insert(vendorStockReturnLines).values(lines.map((l) => ({ returnId, productId: l.productId, quantity: String(Math.round(Number(l.quantity) * 1000) / 1000), unitCost: l.unitCost.trim(), lotCode: trimToNull(l.lotCode ?? '') })));
      return { id: returnId };
    });
  }

  async cancelDraft(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the return is cancelled.');
    await this.db.transaction(async (tx) => {
      const r = await this.lock(tx, ctx.companyId, id);
      if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be cancelled.');
      await tx.update(vendorStockReturns).set({ status: 'cancelled', cancelReason: text.slice(0, 500), updatedAt: new Date() }).where(eq(vendorStockReturns.id, id));
    });
  }

  async post(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<{ number: string }> {
    const { applyStockDelta } = await import('@/server/domains/inventory/service');
    const done = await this.postIn(ctx, id, now, applyStockDelta);
    await this.notify?.returnPosted(done.vendorId, done.number, '', done.reason);
    return { number: done.number };
  }

  private async postIn(ctx: FinanceContext, id: string, now: Date, applyStockDelta: ApplyStockDelta): Promise<{ number: string; vendorId: string; reason: string }> {
    const via = await gateStep(this.db, { companyId: ctx.companyId, step: 'stock_return.post', documentId: id, actorId: ctx.actor.id }, (m) => new FinanceError('WAITING_APPROVAL', m));
    return await this.db.transaction(async (tx) => {
      const r = await this.lock(tx, ctx.companyId, id);
      if (r.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'This return was already posted or cancelled.');
      if (r.createdBy !== null && r.createdBy === ctx.actor.id && via.state !== 'approved' && !(await isRelaxed(tx, ctx.companyId, 'stock_return_writer_posts'))) throw new FinanceError('FOUR_EYES', 'Another person has to post this return: you wrote it. Turn that rule off under Settings, Purchases, Approval, or set up an approval workflow for it.');
      await consumeStep(tx, via, ctx.actor.id);
      const lines = await tx.select().from(vendorStockReturnLines).where(eq(vendorStockReturnLines.returnId, id));
      const number = (await this.numbering.assign('purchase_return', { companyId: ctx.companyId, branchId: null, date: businessDate(now), document: { kind: 'purchase_return', id } }, tx)).number;
      for (const l of lines) {
        const qty = Number(l.quantity);
        const [p] = await tx.select({ stock: products.stockQuantity, name: products.name }).from(products).where(eq(products.id, l.productId)).for('update');
        if (p === undefined) throw new FinanceError('NOT_FOUND', 'A product of this return no longer exists.');
        if (p.stock < qty) throw new FinanceError('STOCK_GONE', `Only ${String(p.stock)} of ${p.name} is in stock, so ${String(qty)} cannot go back.`);
        await applyStockDelta(tx, { productId: l.productId, delta: -qty, changeType: 'stock_return_to_vendor', referenceId: number, actor: ctx.actor.id ?? 'system', note: `Stock returned to the vendor on ${number}: ${String(qty)}${l.lotCode === null ? '' : `, batch ${l.lotCode}`}.`, ...(l.lotCode === null ? {} : { fromLot: l.lotCode }) });
      }
      await tx.update(vendorStockReturns).set({ status: 'posted', number, postedBy: ctx.actor.id, postedAt: now, updatedAt: now }).where(eq(vendorStockReturns.id, id));
      return { number, vendorId: r.vendorId, reason: r.reason };
    });
  }

  async list(companyId: string, limit = 100) {
    const rows = await this.db
      .select({ r: vendorStockReturns, vendor: vendors.legalName })
      .from(vendorStockReturns)
      .innerJoin(vendors, eq(vendors.id, vendorStockReturns.vendorId))
      .where(eq(vendorStockReturns.companyId, companyId))
      .orderBy(desc(vendorStockReturns.createdAt))
      .limit(Math.min(limit, 200));
    return rows.map(({ r, vendor }) => ({ id: r.id, number: r.number, status: r.status, vendorId: r.vendorId, vendor, returnDate: r.returnDate, reason: r.reason, createdAt: r.createdAt.toISOString() }));
  }

  async get(companyId: string, id: string) {
    const [head] = await this.db
      .select({ r: vendorStockReturns, vendor: vendors.legalName })
      .from(vendorStockReturns)
      .innerJoin(vendors, eq(vendors.id, vendorStockReturns.vendorId))
      .where(and(eq(vendorStockReturns.companyId, companyId), eq(vendorStockReturns.id, id)));
    if (head === undefined) return null;
    const lines = await this.db
      .select({ l: vendorStockReturnLines, name: products.name, sku: products.sku })
      .from(vendorStockReturnLines)
      .innerJoin(products, eq(products.id, vendorStockReturnLines.productId))
      .where(eq(vendorStockReturnLines.returnId, id));
    const unitOf = await baseUnitCodes(this.db, lines.map((x) => x.l.productId));
    const ids = [head.r.createdBy, head.r.postedBy].filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x));
    const names = new Map((ids.length === 0 ? [] : await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.name]));
    const who = (x: string | null): string | null => (x === null ? null : (names.get(x) ?? 'Someone'));
    const { r } = head;
    return {
      ret: { id: r.id, number: r.number, status: r.status, vendorId: r.vendorId, returnDate: r.returnDate, reason: r.reason, vendorReference: r.vendorReference, notes: r.notes, cancelReason: r.cancelReason, createdBy: r.createdBy },
      vendor: head.vendor,
      lines: lines.map((x) => ({ id: x.l.id, productId: x.l.productId, name: x.name, sku: x.sku, quantity: x.l.quantity, unit: unitOf.get(x.l.productId) ?? '', unitCost: x.l.unitCost })),
      createdName: who(r.createdBy),
      postedName: who(r.postedBy),
    };
  }
}
