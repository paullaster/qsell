import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { consumeStep, gateStep, requestStep } from '@/server/domains/controls/step-approval';
import { isRelaxed } from '@/server/domains/controls/controls';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  glAccounts, vendorContractLines, vendorContracts, procurementCategories, products, purchaseOrderAmendments, purchaseOrderEvents, purchaseOrderLines, purchaseOrderVersions, purchaseOrders, rfqAwards, rfqLines, rfqQuoteLines, rfqQuotes, productUnits, rfqs, taxCategories, unitsOfMeasure, users, vendorAdvancePayments, vendorBankAccounts, vendorLedgerEntries, vendorPaymentVouchers, vendorSettings, vendors,
  type PurchaseOrderRow, type PurchaseOrderStatus,
} from '@/server/db/drizzle/schema';
import { vendorApprovals } from './approval-gate';
import { DOCUMENT_LINES_MAX, insertInChunks } from './chunks';
import { has, trimToNull } from '@/lib/values';
import { amendmentNeedsApproval, checkPoHeader, checkPoLine, describeChanges, grossCents, lineAmounts, orderTotals, percentFromAmount, toMoney, type PoHeaderForm, type PoLineForm, type Snapshot } from '@/lib/purchase-order';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { refusalText } from '@/lib/separation';
import { FinanceError, releasedByWorkflow, type FinanceContext } from '@/server/domains/finance/errors';
import { callOffProblems, type CallOffLine } from '@/lib/vendor-contract';
import { toCents } from '@/lib/vendor-payment';
import { contractUsage } from './contract-support';
import type { VendorNotifier } from './notifier';
import type { PrequalLifecycle } from './prequal-lifecycle';

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
interface Actor { type: 'user' | 'system' | 'job' | 'integration'; id: string | null }

const MAX_LINES = DOCUMENT_LINES_MAX;
/** Statuses from which an order can be changed only by an amendment. */
const RELEASED: PurchaseOrderStatus[] = ['approved', 'sent', 'confirmed'];

export interface PoSubmitRights {
  maySkipRfq: boolean;
  mayOverrideQualification: boolean;
  overrideReason?: string;
}

export interface PoListFilter {
  status?: string;
  vendorId?: string;
  before?: { createdAt: string; id: string } | null;
  limit?: number;
}

export interface AmendInput {
  header: Pick<PoHeaderForm, 'expectedDate' | 'paymentTerms' | 'deliveryTerms' | 'notesToVendor' | 'requiresAdvancePayment'>;
  lines: (PoLineForm & { id?: string })[];
  reason: string;
}

/**
 * The purchase order as a document (design doc §9): written as a draft, sent for approval by someone other than its writer,
 * given its number when approved, sent to the vendor, confirmed by the vendor, and from then on changed only by amendments that
 * are kept as numbered versions. Vendors must be qualified in the order's category, and an order above the policy value needs a
 * request for quotation unless someone allowed to skip it says why.
 */
export class PurchaseOrderService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly qualification: PrequalLifecycle,
    private readonly notify?: VendorNotifier,
  ) {}

  private async event(tx: Tx | DrizzleDb, actor: Actor, poId: string, event: string, from: string | null, to: string | null, extra: { reason?: string | null; data?: Record<string, unknown> } = {}): Promise<void> {
    await tx.insert(purchaseOrderEvents).values({ poId, event, fromStatus: from, toStatus: to, reasonText: extra.reason ?? null, data: extra.data ?? {}, actorType: actor.type, actorId: actor.id });
  }

  async lock(tx: Tx, companyId: string, poId: string): Promise<PurchaseOrderRow> {
    const [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, poId))).for('update');
    if (po === undefined) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
    return po;
  }

  async settings(companyId: string) {
    const [s] = await this.db.select().from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
    return {
      rfqRequiredAbove: s?.rfqRequiredAbove ?? null,
      amendmentTolerancePercent: s?.amendmentTolerancePercent ?? '0',
      receiptTolerancePercent: s?.receiptTolerancePercent ?? '0',
      inputTaxAccountId: s?.inputTaxAccountId ?? null,
      invoicePriceTolerancePercent: s?.invoicePriceTolerancePercent ?? '2',
      invoicePriceToleranceAmount: s?.invoicePriceToleranceAmount ?? '100',
      invoiceQuantityTolerancePercent: s?.invoiceQuantityTolerancePercent ?? '0',
      paymentThreeEyesAbove: s?.paymentThreeEyesAbove ?? '0',
      paymentEvidenceAbove: s?.paymentEvidenceAbove ?? '0',
      paymentDuplicateDays: String(s?.paymentDuplicateDays ?? 30),
      watchDuplicateWindowDays: String(s?.watchDuplicateWindowDays ?? 7),
      watchNewVendorDays: String(s?.watchNewVendorDays ?? 30),
      watchNewVendorAmount: s?.watchNewVendorAmount ?? '100000',
      holdFlaggedPayments: s?.holdFlaggedPayments ?? true,
      requireEtimsForTax: s?.requireEtimsForTax ?? false,
      writerMayApproveOrders: s?.writerMayApproveOrders ?? false,
    };
  }

  private async writerMayApprove(tx: Tx | DrizzleDb, companyId: string): Promise<boolean> {
    const [s] = await tx.select({ on: vendorSettings.writerMayApproveOrders }).from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
    return s?.on ?? false;
  }

  /** Turns on or off that the writer of an order may also approve it. Other rules are left as they are. */
  async saveApprovalRules(ctx: FinanceContext, input: { writerMayApproveOrders: boolean }): Promise<void> {
    const values = { writerMayApproveOrders: input.writerMayApproveOrders };
    await this.db.insert(vendorSettings).values({ companyId: ctx.companyId, ...values }).onConflictDoUpdate({ target: vendorSettings.companyId, set: { ...values, updatedAt: new Date() } });
  }

  /** An account as people read it: number and name. */
  async accountLabel(companyId: string, accountId: string): Promise<string | null> {
    const [a] = await this.db.select({ no: glAccounts.no, name: glAccounts.name }).from(glAccounts).where(and(eq(glAccounts.companyId, companyId), eq(glAccounts.id, accountId)));
    return a === undefined ? null : `${a.no} ${a.name}`;
  }

  async saveSettings(
    ctx: FinanceContext,
    input: { rfqRequiredAbove: string; amendmentTolerancePercent: string; receiptTolerancePercent?: string; inputTaxAccountId?: string; invoicePriceTolerancePercent?: string; invoicePriceToleranceAmount?: string; invoiceQuantityTolerancePercent?: string; paymentThreeEyesAbove?: string; paymentEvidenceAbove?: string; paymentDuplicateDays?: string; watchDuplicateWindowDays?: string; watchNewVendorDays?: string; watchNewVendorAmount?: string; holdFlaggedPayments?: boolean; requireEtimsForTax?: boolean },
  ): Promise<void> {
    const above = trimToNull(input.rfqRequiredAbove);
    if (above !== null && !/^\d{1,12}(\.\d{1,2})?$/.test(above)) throw new FinanceError('INVALID', 'The value above which a request for quotation is required is an amount, like 500000, or empty for never.');
    const percent = (value: string | undefined, fallback: string, what: string): string => {
      const v = (value ?? '').trim() === '' ? fallback : (value ?? '').trim();
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(v) || Number(v) > 100) throw new FinanceError('INVALID', `${what} is a percentage from 0 to 100.`);
      return v;
    };
    const tol = percent(input.amendmentTolerancePercent, '0', 'The tolerance');
    const rec = percent(input.receiptTolerancePercent, '0', 'The delivery tolerance');
    const pricePct = percent(input.invoicePriceTolerancePercent, '2', 'The invoice price tolerance');
    const qtyPct = percent(input.invoiceQuantityTolerancePercent, '0', 'The invoice quantity tolerance');
    const amountText = (input.invoicePriceToleranceAmount ?? '').trim() === '' ? '100' : (input.invoicePriceToleranceAmount ?? '').trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(amountText)) throw new FinanceError('INVALID', 'The invoice price tolerance amount is an amount, like 100.');
    const threeText = (input.paymentThreeEyesAbove ?? '').trim() === '' ? '0' : (input.paymentThreeEyesAbove ?? '').trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(threeText)) throw new FinanceError('INVALID', 'The value from which a payment needs three people is an amount, like 100000, or 0 for never.');
    const evidenceText = (input.paymentEvidenceAbove ?? '').trim() === '' ? '0' : (input.paymentEvidenceAbove ?? '').trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(evidenceText)) throw new FinanceError('INVALID', 'The value from which a payment needs a supporting document is an amount, like 50000, or 0 for never.');
    const whole = (value: string | undefined, fallback: number, max: number, what: string): number => {
      const t = (value ?? '').trim();
      if (t === '') return fallback;
      if (!/^\d{1,4}$/.test(t) || Number(t) > max) throw new FinanceError('INVALID', `${what} is a whole number of days from 0 to ${String(max)}.`);
      return Number(t);
    };
    const dupDays = whole(input.watchDuplicateWindowDays, 7, 365, 'The window for look-alike invoices');
    const payDupDays = whole(input.paymentDuplicateDays, 30, 365, 'The window for a repeated payment');
    const newDays = whole(input.watchNewVendorDays, 30, 3650, 'The time a vendor counts as new');
    const newAmount = (input.watchNewVendorAmount ?? '').trim() === '' ? '100000' : (input.watchNewVendorAmount ?? '').trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(newAmount)) throw new FinanceError('INVALID', 'The payment value to watch for a new vendor is an amount, like 100000, or 0 for never.');
    let tax: string | null = null;
    if (has(input.inputTaxAccountId)) {
      const [account] = await this.db.select({ id: glAccounts.id }).from(glAccounts).where(and(eq(glAccounts.companyId, ctx.companyId), eq(glAccounts.id, input.inputTaxAccountId), eq(glAccounts.type, 'posting'), eq(glAccounts.blocked, false)));
      if (account === undefined) throw new FinanceError('INVALID', 'Choose an account that can be posted to for the input tax.');
      tax = account.id;
    }
    // What the caller did not mention is left as it is.
    const values = {
      rfqRequiredAbove: above,
      amendmentTolerancePercent: tol,
      receiptTolerancePercent: rec,
      ...(input.inputTaxAccountId === undefined ? {} : { inputTaxAccountId: tax }),
      ...(input.invoicePriceTolerancePercent === undefined ? {} : { invoicePriceTolerancePercent: pricePct }),
      ...(input.invoicePriceToleranceAmount === undefined ? {} : { invoicePriceToleranceAmount: amountText }),
      ...(input.invoiceQuantityTolerancePercent === undefined ? {} : { invoiceQuantityTolerancePercent: qtyPct }),
      ...(input.paymentThreeEyesAbove === undefined ? {} : { paymentThreeEyesAbove: threeText }),
      ...(input.paymentEvidenceAbove === undefined ? {} : { paymentEvidenceAbove: evidenceText }),
      ...(input.paymentDuplicateDays === undefined ? {} : { paymentDuplicateDays: payDupDays }),
      ...(input.watchDuplicateWindowDays === undefined ? {} : { watchDuplicateWindowDays: dupDays }),
      ...(input.watchNewVendorDays === undefined ? {} : { watchNewVendorDays: newDays }),
      ...(input.watchNewVendorAmount === undefined ? {} : { watchNewVendorAmount: newAmount }),
      ...(input.holdFlaggedPayments === undefined ? {} : { holdFlaggedPayments: input.holdFlaggedPayments }),
      ...(input.requireEtimsForTax === undefined ? {} : { requireEtimsForTax: input.requireEtimsForTax }),
    };
    await this.db.insert(vendorSettings).values({ companyId: ctx.companyId, ...values }).onConflictDoUpdate({ target: vendorSettings.companyId, set: { ...values, updatedAt: new Date() } });
  }

  private checkLines(lines: PoLineForm[]): void {
    if (lines.length === 0) throw new FinanceError('INVALID', 'Add at least one line.');
    if (lines.length > MAX_LINES) throw new FinanceError('TOO_MANY', `An order can have at most ${String(MAX_LINES)} lines.`);
    lines.forEach((l, i) => {
      const first = Object.values(checkPoLine(l))[0];
      if (has(first)) throw new FinanceError('INVALID', `Line ${String(i + 1)}: ${first}`);
    });
  }

  /** A unit written on a line is one of the units of measure (by code, name or symbol), or was already on this order before the change. */
  async checkUnits(tx: Tx, lines: PoLineForm[], poId: string | null): Promise<void> {
    const wanted = [...new Set(lines.map((l) => l.unit.trim().toLowerCase()))];
    const had = poId === null ? [] : (await tx.select({ unit: purchaseOrderLines.unit }).from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId))).map((r) => r.unit.trim().toLowerCase());
    const unknown = wanted.filter((u) => !had.includes(u));
    if (unknown.length === 0) return;
    const known = await tx.select({ code: unitsOfMeasure.code, name: unitsOfMeasure.name, symbol: unitsOfMeasure.symbol }).from(unitsOfMeasure).where(eq(unitsOfMeasure.isActive, true));
    const names = new Set(known.flatMap((k) => [k.code, k.name, k.symbol ?? ''].map((x) => x.trim().toLowerCase()).filter((x) => x !== '')));
    const bad = lines.findIndex((l) => unknown.includes(l.unit.trim().toLowerCase()) && !names.has(l.unit.trim().toLowerCase()));
    if (bad >= 0) throw new FinanceError('INVALID', `Line ${String(bad + 1)}: choose the unit from the list. “${lines[bad]?.unit.trim() ?? ''}” is not one of the units of measure.`);
  }

  /**
   * What the server keeps of each line's tax and discount. The tax is a rule of the company (its rate is read from the rule, never
   * from the screen); a line with none chosen keeps the rate it already had if it was written before taxes were chosen, and otherwise
   * has none. A discount entered as an amount is turned into its percentage here, so everything that reads the percentage agrees.
   */
  async resolveLines<T extends PoLineForm & { id?: string }>(tx: Tx, lines: T[], poId: string | null): Promise<T[]> {
    const ids = [...new Set(lines.flatMap((l) => (has(l.taxCategoryId) ? [l.taxCategoryId] : [])))];
    const rules = ids.length === 0 ? [] : await tx.select({ id: taxCategories.id, rate: taxCategories.rate, isActive: taxCategories.isActive, isInclusive: taxCategories.isInclusive }).from(taxCategories).where(inArray(taxCategories.id, ids));
    const byRate = lines.some((l) => !has(l.taxCategoryId) && Number(l.taxRate === '' ? '0' : l.taxRate) > 0) ? await tx.select({ id: taxCategories.id, rate: taxCategories.rate }).from(taxCategories).where(and(eq(taxCategories.isActive, true), eq(taxCategories.isInclusive, false))).orderBy(asc(taxCategories.id)) : [];
    const had = poId === null ? [] : await tx.select({ id: purchaseOrderLines.id, taxRate: purchaseOrderLines.taxRate, taxCategoryId: purchaseOrderLines.taxCategoryId }).from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
    const sizes = await this.unitSizes(tx, lines);
    return lines.map((l, i) => {
      const where = `Line ${String(i + 1)}: `;
      let taxRate: string;
      let taxCategoryId: string | null = null;
      if (has(l.taxCategoryId)) {
        const rule = rules.find((r) => r.id === l.taxCategoryId);
        if (rule?.isActive !== true) throw new FinanceError('INVALID', `${where}choose the tax from the list.`);
        if (rule.isInclusive) throw new FinanceError('INVALID', `${where}that tax is included in the price. An order is written at the price before tax, so choose a tax that is added.`);
        taxRate = Number(rule.rate).toFixed(2);
        taxCategoryId = rule.id;
      } else {
        // No tax chosen. A line written before taxes were chosen keeps the rate it had. A rate that is stated (by a caller other than
        // the screen) is accepted only when it is the rate of one of the company's taxes, and then that tax is the one chosen. No rate
        // means no tax.
        const was = l.id === undefined ? undefined : had.find((x) => x.id === l.id);
        const stated = Number(l.taxRate === '' ? '0' : l.taxRate);
        if (was?.taxCategoryId === null && Number(was.taxRate) === stated) taxRate = was.taxRate;
        else if (stated === 0) taxRate = '0';
        else {
          const match = byRate.find((r) => Number(r.rate) === stated);
          if (match === undefined) throw new FinanceError('INVALID', `${where}${String(stated)}% is not the rate of any of the company's taxes. Choose the tax.`);
          taxRate = stated.toFixed(2);
          taxCategoryId = match.id;
        }
      }
      if (has(l.discountAmount)) {
        const percent = percentFromAmount(grossCents(l), Math.round(Number(l.discountAmount) * 100));
        return { ...l, taxRate, taxCategoryId: taxCategoryId ?? '', discountPercent: percent.toFixed(4), discountAmount: Number(l.discountAmount).toFixed(2), unitSize: sizes[i] ?? '1' };
      }
      return { ...l, taxRate, taxCategoryId: taxCategoryId ?? '', discountAmount: '', unitSize: sizes[i] ?? '1' };
    });
  }

  /**
   * How many of each stock item's own unit one of the line's unit holds, read from the item's units: 1 for its own unit (or a line
   * that is not a stock item), the packaging unit's size for a case or pack. A unit that is none of the item's is left at 1; receiving
   * then refuses it, as before.
   */
  async unitSizes(tx: Tx, lines: PoLineForm[]): Promise<string[]> {
    const productIds = [...new Set(lines.flatMap((l) => (has(l.productId) ? [l.productId] : [])))];
    if (productIds.length === 0) return lines.map(() => '1');
    const own = await tx.select({ id: products.id, code: unitsOfMeasure.code, name: unitsOfMeasure.name, symbol: unitsOfMeasure.symbol }).from(products).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId)).where(inArray(products.id, productIds));
    const others = await tx.select({ productId: productUnits.productId, size: productUnits.qtyPerBase, code: unitsOfMeasure.code, name: unitsOfMeasure.name, symbol: unitsOfMeasure.symbol }).from(productUnits).innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId)).where(inArray(productUnits.productId, productIds));
    const is = (u: { code: string; name: string; symbol: string | null }, written: string) => [u.code, u.name, u.symbol ?? ''].some((x) => x.trim() !== '' && x.trim().toLowerCase() === written);
    return lines.map((l) => {
      if (!has(l.productId)) return '1';
      const written = l.unit.trim().toLowerCase();
      const base = own.find((o) => o.id === l.productId);
      if (base !== undefined && is(base, written)) return '1';
      const alt = others.find((o) => o.productId === l.productId && is(o, written));
      return alt === undefined ? '1' : String(Number(alt.size));
    });
  }

  lineRows(poId: string, lines: PoLineForm[], awardIds: (string | null)[] = []) {
    return lines.map((l, i) => ({
      poId,
      position: i,
      productId: trimToNull(l.productId),
      description: l.description.trim(),
      specification: trimToNull(l.specification),
      quantity: l.quantity.trim(),
      unit: l.unit.trim(),
      unitSize: has(l.unitSize) ? l.unitSize : '1',
      unitPrice: l.unitPrice.trim(),
      discountPercent: l.discountPercent.trim() === '' ? '0' : l.discountPercent.trim(),
      discountAmount: trimToNull(l.discountAmount),
      taxCategoryId: trimToNull(l.taxCategoryId),
      taxRate: l.taxRate.trim() === '' ? '0' : l.taxRate.trim(),
      lineTotal: toMoney(lineAmounts(l).total),
      expectedDate: trimToNull(l.expectedDate),
      awardId: awardIds[i] ?? null,
    }));
  }

  private async vendorOf(tx: Tx | DrizzleDb, companyId: string, vendorId: string) {
    const [v] = await tx.select({ id: vendors.id, status: vendors.status, block: vendors.block, legalName: vendors.legalName }).from(vendors).where(and(eq(vendors.companyId, companyId), eq(vendors.id, vendorId)));
    if (v === undefined) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    return v;
  }

  /** Creates (id null) or rewrites a draft. Only someone allowed to flag advances can turn that flag on or off. */
  async saveDraft(ctx: FinanceContext, id: string | null, header: PoHeaderForm, inputLines: (PoLineForm & { id?: string })[], mayFlagAdvance: boolean): Promise<{ id: string }> {
    const first = Object.values(checkPoHeader(header))[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    this.checkLines(inputLines);
    return await this.db.transaction(async (tx) => {
      const v = await this.vendorOf(tx, ctx.companyId, header.vendorId);
      if (v.status === 'archived') throw new FinanceError('NOT_ALLOWED', 'An archived vendor cannot be ordered from.');
      const [cat] = await tx.select({ id: procurementCategories.id }).from(procurementCategories).where(and(eq(procurementCategories.companyId, ctx.companyId), eq(procurementCategories.id, header.categoryId)));
      if (cat === undefined) throw new FinanceError('NOT_FOUND', 'That category does not exist.');
      let existing: PurchaseOrderRow | null = null;
      if (id !== null) {
        existing = await this.lock(tx, ctx.companyId, id);
        if (existing.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be edited. Change a released order by an amendment.');
        if (existing.contractId !== null) throw new FinanceError('FROM_CONTRACT', 'This order was called off a contract at the contract’s prices. To change it, cancel it and call off another, or amend it once released.');
      }
      await this.checkUnits(tx, inputLines, id);
      const lines = await this.resolveLines(tx, inputLines, id);
      const totals = orderTotals(lines);
      if (header.requiresAdvancePayment !== (existing?.requiresAdvancePayment ?? false) && !mayFlagAdvance) throw new FinanceError('NOT_ALLOWED', 'Only someone allowed to flag advance payments can change that setting.');
      const fromRfq = existing?.rfqId != null;
      if (!fromRfq && !has(header.noRfqReason)) throw new FinanceError('INVALID', 'Say why this order is not from a request for quotation.');
      const values = {
        vendorId: header.vendorId,
        categoryId: header.categoryId,
        orderDate: header.orderDate,
        expectedDate: trimToNull(header.expectedDate),
        currency: header.currency.trim().toUpperCase(),
        paymentTerms: trimToNull(header.paymentTerms),
        deliveryTerms: trimToNull(header.deliveryTerms),
        notesToVendor: trimToNull(header.notesToVendor),
        internalNotes: trimToNull(header.internalNotes),
        requiresAdvancePayment: header.requiresAdvancePayment,
        advanceBasis: header.requiresAdvancePayment ? header.advanceBasis : '',
        advanceValue: header.requiresAdvancePayment && header.advanceBasis !== '' ? Number(header.advanceValue).toFixed(2) : '0',
        noRfq: !fromRfq,
        noRfqReason: fromRfq ? null : header.noRfqReason.trim().slice(0, 500),
        subtotal: toMoney(totals.subtotal),
        taxTotal: toMoney(totals.tax),
        total: toMoney(totals.total),
        updatedAt: new Date(),
      };
      let poId: string;
      if (existing === null) {
        const [made] = await tx.insert(purchaseOrders).values({ companyId: ctx.companyId, ...values, buyerId: ctx.actor.id, createdBy: ctx.actor.id }).returning({ id: purchaseOrders.id });
        if (made === undefined) throw new FinanceError('NOT_SAVED', 'The order could not be saved.');
        poId = made.id;
        await this.event(tx, ctx.actor, poId, 'created', null, 'draft');
      } else {
        await tx.update(purchaseOrders).set(values).where(eq(purchaseOrders.id, existing.id));
        await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.poId, existing.id));
        poId = existing.id;
      }
      await insertInChunks(tx, purchaseOrderLines, this.lineRows(poId, lines));
      return { id: poId };
    });
  }

  /**
   * Writes the details of an order and nothing of its lines (those are kept as they are written, a page at a time): a new one is made as a
   * draft with no lines, an existing draft is changed and its totals left as its lines make them.
   */
  async saveHeader(ctx: FinanceContext, id: string | null, header: PoHeaderForm, mayFlagAdvance: boolean): Promise<{ id: string }> {
    const first = Object.values(checkPoHeader(header))[0];
    if (has(first)) throw new FinanceError('INVALID', first);
    return await this.db.transaction(async (tx) => {
      const v = await this.vendorOf(tx, ctx.companyId, header.vendorId);
      if (v.status === 'archived') throw new FinanceError('NOT_ALLOWED', 'An archived vendor cannot be ordered from.');
      const [cat] = await tx.select({ id: procurementCategories.id }).from(procurementCategories).where(and(eq(procurementCategories.companyId, ctx.companyId), eq(procurementCategories.id, header.categoryId)));
      if (cat === undefined) throw new FinanceError('NOT_FOUND', 'That category does not exist.');
      let existing: PurchaseOrderRow | null = null;
      if (id !== null) {
        existing = await this.lock(tx, ctx.companyId, id);
        if (existing.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'Only a draft can be edited. Change a released order by an amendment.');
        if (existing.contractId !== null) throw new FinanceError('FROM_CONTRACT', 'This order was called off a contract at the contract’s prices. To change it, cancel it and call off another, or amend it once released.');
      }
      if (header.requiresAdvancePayment !== (existing?.requiresAdvancePayment ?? false) && !mayFlagAdvance) throw new FinanceError('NOT_ALLOWED', 'Only someone allowed to flag advance payments can change that setting.');
      const fromRfq = existing?.rfqId != null;
      if (!fromRfq && !has(header.noRfqReason)) throw new FinanceError('INVALID', 'Say why this order is not from a request for quotation.');
      const values = {
        vendorId: header.vendorId, categoryId: header.categoryId, orderDate: header.orderDate, expectedDate: trimToNull(header.expectedDate), currency: header.currency.trim().toUpperCase(),
        paymentTerms: trimToNull(header.paymentTerms), deliveryTerms: trimToNull(header.deliveryTerms), notesToVendor: trimToNull(header.notesToVendor), internalNotes: trimToNull(header.internalNotes),
        requiresAdvancePayment: header.requiresAdvancePayment, advanceBasis: header.requiresAdvancePayment ? header.advanceBasis : '', advanceValue: header.requiresAdvancePayment && header.advanceBasis !== '' ? Number(header.advanceValue).toFixed(2) : '0', noRfq: !fromRfq, noRfqReason: fromRfq ? null : header.noRfqReason.trim().slice(0, 500), updatedAt: new Date(),
      };
      if (existing === null) {
        const [made] = await tx.insert(purchaseOrders).values({ companyId: ctx.companyId, ...values, buyerId: ctx.actor.id, createdBy: ctx.actor.id }).returning({ id: purchaseOrders.id });
        if (made === undefined) throw new FinanceError('NOT_SAVED', 'The order could not be saved.');
        await this.event(tx, ctx.actor, made.id, 'created', null, 'draft');
        return { id: made.id };
      }
      await tx.update(purchaseOrders).set(values).where(eq(purchaseOrders.id, existing.id));
      return { id: existing.id };
    });
  }

  /**
   * An order made at the dock for goods that arrived without one: sent at once and marked, so the books and the matching of the
   * vendor's invoice work as for any other order. Who may do this, and up to what value, is decided by the caller.
   */
  async createWalkIn(ctx: FinanceContext, input: { vendorId: string; categoryId: string; orderDate: string; currency: string; lines: PoLineForm[] }): Promise<{ id: string; number: string; lineIds: string[] }> {
    this.checkLines(input.lines);
    const totals = orderTotals(input.lines);
    return await this.db.transaction(async (tx) => {
      const v = await this.vendorOf(tx, ctx.companyId, input.vendorId);
      if (v.status !== 'active' || v.block === 'all') throw new FinanceError('VENDOR_NOT_ACTIVE', 'This vendor is not active or is blocked, so goods cannot be received from it.');
      const [cat] = await tx.select({ id: procurementCategories.id }).from(procurementCategories).where(and(eq(procurementCategories.companyId, ctx.companyId), eq(procurementCategories.id, input.categoryId)));
      if (cat === undefined) throw new FinanceError('NOT_FOUND', 'That category does not exist.');
      const now = new Date();
      const [made] = await tx.insert(purchaseOrders).values({ companyId: ctx.companyId, vendorId: input.vendorId, categoryId: input.categoryId, orderDate: input.orderDate, currency: input.currency.trim().toUpperCase(), noRfq: true, noRfqReason: 'Goods arrived without an order', internalNotes: 'Made at the dock: the goods arrived without an order.', subtotal: toMoney(totals.subtotal), taxTotal: toMoney(totals.tax), total: toMoney(totals.total), buyerId: ctx.actor.id, createdBy: ctx.actor.id }).returning({ id: purchaseOrders.id });
      if (made === undefined) throw new FinanceError('NOT_SAVED', 'The order could not be saved.');
      const { number } = await this.numbering.assign('purchase_order', { companyId: ctx.companyId, branchId: null, date: businessDate(now), document: { kind: 'purchase_order', id: made.id } }, tx);
      const lines = await tx.insert(purchaseOrderLines).values(this.lineRows(made.id, input.lines)).returning({ id: purchaseOrderLines.id, position: purchaseOrderLines.position });
      await tx.update(purchaseOrders).set({ number, status: 'sent', sentAt: now }).where(eq(purchaseOrders.id, made.id));
      await this.event(tx, ctx.actor, made.id, 'created', null, 'sent', { reason: 'Goods arrived without an order', data: { walkIn: true, number } });
      return { id: made.id, number, lineIds: lines.sort((x, y) => x.position - y.position).map((l) => l.id) };
    });
  }

  /**
   * An order called off a contract: priced from the contract, never from the browser, and refused when it would take more than the
   * contract allows (per line, or overall), or when the contract is not in force on the order date. The contract row is locked, so
   * two call-offs cannot both take the last of it.
   */
  async createFromContract(ctx: FinanceContext, contractId: string, asked: CallOffLine[], input: { expectedDate: string; notes: string }, today: string = businessDate()): Promise<{ id: string }> {
    return await this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(vendorContracts).where(and(eq(vendorContracts.companyId, ctx.companyId), eq(vendorContracts.id, contractId))).for('update');
      if (c === undefined) throw new FinanceError('NOT_FOUND', 'That contract does not exist.');
      if (asked.length > DOCUMENT_LINES_MAX) throw new FinanceError('TOO_MANY', `An order can have at most ${DOCUMENT_LINES_MAX.toLocaleString('en')} lines.`);
      // Only the lines asked for are read, in one statement, so a contract of ten thousand lines costs an order of ten what it should.
      const askedIds = [...new Set(asked.map((a) => a.contractLineId))].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
      const cLines = askedIds.length === 0 ? [] : await tx.select().from(vendorContractLines).where(and(eq(vendorContractLines.contractId, contractId), sql`${vendorContractLines.id} = ANY(${`{${askedIds.join(',')}}`}::uuid[])`)).orderBy(asc(vendorContractLines.position));
      const cLineById = new Map(cLines.map((l) => [l.id, l]));
      const used = await contractUsage(tx, contractId);
      const problems = callOffProblems({
        status: c.status,
        validFrom: c.validFrom,
        validTo: c.validTo,
        orderDate: today,
        maxValueCents: c.maxValue === null ? null : toCents(c.maxValue),
        usedValueCents: used.valueCents,
        lines: cLines.map((l) => ({ id: l.id, description: l.description, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRate: l.taxRate, maxQuantity: l.maxQuantity, usedQuantity: used.perLine.get(l.id) ?? 0 })),
        asked,
      });
      if (problems[0] !== undefined) throw new FinanceError('OVER_CONTRACT', problems[0]);
      if (input.expectedDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(input.expectedDate)) throw new FinanceError('INVALID', 'Use a date like 2026-12-31.');
      await this.vendorOf(tx, ctx.companyId, c.vendorId);
      const lines: (PoLineForm & { contractLineId: string })[] = asked.map((a) => {
        const l = cLineById.get(a.contractLineId);
        if (l === undefined) throw new FinanceError('NOT_FOUND', 'One of the lines is not on the contract.');
        return { contractLineId: l.id, productId: l.productId ?? '', description: l.description, specification: l.specification ?? '', quantity: a.quantity.trim(), unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRate: l.taxRate, expectedDate: input.expectedDate };
      });
      this.checkLines(lines);
      const totals = orderTotals(lines);
      const [made] = await tx
        .insert(purchaseOrders)
        .values({ companyId: ctx.companyId, vendorId: c.vendorId, categoryId: c.categoryId, contractId, orderDate: today, expectedDate: trimToNull(input.expectedDate), currency: c.currency, noRfq: false, internalNotes: trimToNull(`From contract ${c.number ?? ''}. ${input.notes}`.trim()), subtotal: toMoney(totals.subtotal), taxTotal: toMoney(totals.tax), total: toMoney(totals.total), buyerId: ctx.actor.id, createdBy: ctx.actor.id })
        .returning({ id: purchaseOrders.id });
      if (made === undefined) throw new FinanceError('NOT_SAVED', 'The order could not be made.');
      const rows = this.lineRows(made.id, lines).map((r, i) => ({ ...r, contractLineId: lines[i]?.contractLineId ?? null }));
      await insertInChunks(tx, purchaseOrderLines, rows);
      await this.event(tx, ctx.actor, made.id, 'created_from_contract', null, 'draft', { data: { contract: c.number } });
      return { id: made.id };
    });
  }

  /** "Make order": one draft per awarded vendor, from what the award says, nothing re-typed. Safe to repeat. */
  async createFromAward(ctx: FinanceContext, rfqId: string, vendorId: string, today: string = businessDate()): Promise<{ id: string; created: boolean }> {
    return await this.db.transaction(async (tx) => {
      const [r] = await tx.select().from(rfqs).where(and(eq(rfqs.companyId, ctx.companyId), eq(rfqs.id, rfqId))).for('update');
      if (r === undefined) throw new FinanceError('NOT_FOUND', 'That request for quotation does not exist.');
      if (r.status !== 'awarded') throw new FinanceError('NOT_AWARDED', 'Orders are made from an award, once the request is awarded.');
      const [already] = await tx.select({ id: purchaseOrders.id }).from(purchaseOrders).where(and(eq(purchaseOrders.rfqId, rfqId), eq(purchaseOrders.vendorId, vendorId), sql`${purchaseOrders.status} <> 'cancelled'`));
      if (already !== undefined) return { id: already.id, created: false };
      const awards = await tx.select({ a: rfqAwards, line: rfqLines, ql: rfqQuoteLines, quote: rfqQuotes }).from(rfqAwards).innerJoin(rfqLines, eq(rfqLines.id, rfqAwards.rfqLineId)).innerJoin(rfqQuoteLines, eq(rfqQuoteLines.id, rfqAwards.quoteLineId)).innerJoin(rfqQuotes, eq(rfqQuotes.id, rfqQuoteLines.quoteId)).where(and(eq(rfqAwards.rfqId, rfqId), eq(rfqAwards.vendorId, vendorId))).orderBy(asc(rfqLines.position));
      if (awards.length === 0) throw new FinanceError('NOT_AWARDED', 'That vendor was not awarded anything on this request.');
      await this.vendorOf(tx, ctx.companyId, vendorId);
      const quote = required(awards[0]).quote;
      const lines: PoLineForm[] = awards.map(({ a, line, ql }) => ({
        productId: line.productId ?? '',
        description: line.description,
        specification: line.specification ?? '',
        quantity: a.quantity,
        unit: line.unit,
        unitPrice: a.unitPrice,
        discountPercent: '0',
        taxRate: ql.taxRate,
        expectedDate: ql.leadTimeDays === null ? (line.requiredDate ?? '') : new Date(new Date(`${today}T00:00:00Z`).getTime() + ql.leadTimeDays * 86_400_000).toISOString().slice(0, 10),
      }));
      this.checkLines(lines);
      const totals = orderTotals(lines);
      const [made] = await tx
        .insert(purchaseOrders)
        .values({
          companyId: ctx.companyId, vendorId, categoryId: r.categoryId, rfqId, quoteId: quote.id, orderDate: today, expectedDate: r.requiredBy, branchId: r.branchId, currency: r.currency,
          paymentTerms: quote.paymentTerms, deliveryTerms: quote.deliveryTerms, noRfq: false, subtotal: toMoney(totals.subtotal), taxTotal: toMoney(totals.tax), total: toMoney(totals.total), buyerId: ctx.actor.id, createdBy: ctx.actor.id,
        })
        .returning({ id: purchaseOrders.id });
      if (made === undefined) throw new FinanceError('NOT_SAVED', 'The order could not be made.');
      await insertInChunks(tx, purchaseOrderLines, this.lineRows(made.id, lines, awards.map((x) => x.a.id)));
      await this.event(tx, ctx.actor, made.id, 'created_from_award', null, 'draft', { data: { rfqId, rfqNumber: r.number } });
      return { id: made.id, created: true };
    });
  }

  async submit(ctx: FinanceContext, id: string, rights: PoSubmitRights, today: string = businessDate()): Promise<void> {
    const settings = await this.settings(ctx.companyId);
    await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      if (po.status !== 'draft') throw new FinanceError('NOT_DRAFT', 'This order was already sent for approval.');
      if (po.createdBy !== ctx.actor.id) throw new FinanceError('NOT_YOURS', 'Only the person who wrote the order sends it for approval.');
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id));
      if (n === 0 || Number(po.total) <= 0) throw new FinanceError('INVALID', 'An order needs at least one line and a value above zero.');
      const v = await this.vendorOf(tx, ctx.companyId, po.vendorId);
      if (v.status !== 'active' || v.block === 'all') throw new FinanceError('VENDOR_NOT_ACTIVE', 'This vendor is not active or is blocked, so it cannot be ordered from.');
      let override: string | null = null;
      if ((await this.qualification.qualificationOf(ctx.companyId, po.vendorId, po.categoryId, today)) === null) {
        if (!rights.mayOverrideQualification) throw new FinanceError('NOT_QUALIFIED', 'This vendor is not qualified in the order’s category. Qualify it first, or ask someone allowed to override.');
        if (!has(trimToNull(rights.overrideReason))) throw new FinanceError('OVERRIDE_REASON', 'Say why you are ordering from a vendor that is not qualified (this is reported).');
        override = (rights.overrideReason ?? '').trim().slice(0, 500);
      }
      if (po.noRfq && settings.rfqRequiredAbove !== null && Number(po.total) > Number(settings.rfqRequiredAbove) && !rights.maySkipRfq) {
        throw new FinanceError('RFQ_REQUIRED', `An order above ${settings.rfqRequiredAbove} needs a request for quotation. Someone allowed to skip it must send this one.`);
      }
      await tx.update(purchaseOrders).set({ status: 'pending_approval', submittedAt: new Date(), qualificationOverrideReason: override, updatedAt: new Date() }).where(eq(purchaseOrders.id, id));
      const route = await vendorApprovals.submit(tx, { companyId: ctx.companyId, trigger: 'po.release', documentId: id, requestedBy: ctx.actor.id ?? '', amount: Number(po.total), snapshot: { vendor: { id: po.vendorId }, categoryId: po.categoryId, currency: po.currency, noRfq: po.noRfq, qualificationOverride: override !== null, requiresAdvancePayment: po.requiresAdvancePayment } });
      await this.event(tx, ctx.actor, id, 'submitted', 'draft', 'pending_approval', { reason: override, data: { ...(override === null ? {} : { qualificationOverride: true }), ...(route === 'waiting' ? { workflow: true } : {}) } });
    });
  }

  private snapshot(po: PurchaseOrderRow, lines: { description: string; quantity: string; unit: string; unitPrice: string; discountPercent: string; taxRate: string; expectedDate: string | null }[]): Snapshot & Record<string, unknown> {
    return { total: po.total, expectedDate: po.expectedDate, paymentTerms: po.paymentTerms, deliveryTerms: po.deliveryTerms, requiresAdvancePayment: po.requiresAdvancePayment, lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, taxRate: l.taxRate, expectedDate: l.expectedDate })) };
  }

  /** A person other than the writer approves; the order gets its number and its first version. */
  async approve(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<{ number: string }> {
    return await this.db.transaction(async (tx) => {
      await vendorApprovals.refuseIfHeld(tx, ctx.companyId, 'vendor_po', id);
      return await this.approveIn(tx, ctx, id, now);
    });
  }

  /** The approval inside the caller's transaction: by a person here, or by the engine when its workflow is complete. */
  async approveIn(tx: Parameters<Parameters<DrizzleDb['transaction']>[0]>[0], ctx: FinanceContext, id: string, now: Date = new Date()): Promise<{ number: string }> {
    const po = await this.lock(tx, ctx.companyId, id);
    if (po.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'This order is not waiting for approval.');
    if (po.createdBy === ctx.actor.id && !releasedByWorkflow(ctx) && !(await this.writerMayApprove(tx, ctx.companyId))) throw new FinanceError('FOUR_EYES', refusalText('wrote this order', 'approve', 'purchasing'));
    const number = po.number ?? (await this.numbering.assign('purchase_order', { companyId: ctx.companyId, branchId: null, date: businessDate(now), document: { kind: 'purchase_order', id } }, tx)).number;
    await tx.update(purchaseOrders).set({ status: 'approved', number, approvedBy: ctx.actor.id, approvedAt: now, updatedAt: now }).where(eq(purchaseOrders.id, id));
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id)).orderBy(asc(purchaseOrderLines.position));
    await tx.insert(purchaseOrderVersions).values({ poId: id, version: po.version, snapshot: this.snapshot(po, lines), reason: 'First release', createdBy: ctx.actor.id }).onConflictDoNothing();
    await this.event(tx, ctx.actor, id, 'approved', 'pending_approval', 'approved', { data: { number } });
    return { number };
  }

  /** The workflow refused it, was withdrawn or was reopened: back to a draft the writer can change and send again. */
  async backFromWorkflow(tx: Parameters<Parameters<DrizzleDb['transaction']>[0]>[0], id: string, why: string): Promise<void> {
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
    if (po?.status !== 'pending_approval') return;
    await tx.update(purchaseOrders).set({ status: 'draft', updatedAt: new Date() }).where(eq(purchaseOrders.id, id));
    await this.event(tx, { type: 'system', id: null }, id, 'rejected', 'pending_approval', 'draft', { reason: why.slice(0, 500) });
  }

  async reject(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the order is sent back.');
    await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      if (po.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'This order is not waiting for approval.');
      await vendorApprovals.refuseIfHeld(tx, ctx.companyId, 'vendor_po', id);
      if (po.createdBy === ctx.actor.id && !(await this.writerMayApprove(tx, ctx.companyId))) throw new FinanceError('FOUR_EYES', 'You wrote this order; take it back instead.');
      await tx.update(purchaseOrders).set({ status: 'draft', updatedAt: new Date() }).where(eq(purchaseOrders.id, id));
      await this.event(tx, ctx.actor, id, 'rejected', 'pending_approval', 'draft', { reason: text.slice(0, 500) });
    });
  }

  /** Takes an order back to a draft before it has gone to the vendor. Its number, if it has one, is kept. */
  async reopen(ctx: FinanceContext, id: string, reason: string): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the order is reopened.');
    await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      if (po.status !== 'pending_approval' && po.status !== 'approved') throw new FinanceError('NOT_ALLOWED', 'Only an order that has not gone to the vendor can be reopened. Use an amendment after that.');
      await vendorApprovals.refuseIfHeld(tx, ctx.companyId, 'vendor_po', id);
      await tx.update(purchaseOrders).set({ status: 'draft', approvedBy: null, approvedAt: null, updatedAt: new Date() }).where(eq(purchaseOrders.id, id));
      await this.event(tx, ctx.actor, id, 'reopened', po.status, 'draft', { reason: text.slice(0, 500) });
    });
  }

  async send(ctx: FinanceContext, id: string, now: Date = new Date()): Promise<void> {
    const d = await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      if (po.status !== 'approved') throw new FinanceError('NOT_APPROVED', 'Only an approved order is sent to the vendor.');
      await tx.update(purchaseOrders).set({ status: 'sent', sentAt: now, updatedAt: now }).where(eq(purchaseOrders.id, id));
      await this.event(tx, ctx.actor, id, 'sent', 'approved', 'sent');
      return po;
    });
    await this.notify?.poSent(d.vendorId, d.number ?? '', d.total, d.currency, d.expectedDate);
  }

  /** Staff record that the vendor accepted (a phone call, a signed copy). The vendor can also confirm in the portal. */
  async recordConfirmation(ctx: FinanceContext, id: string, note: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(note);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say how the vendor confirmed (who and how).');
    await this.confirmIn(id, ctx.companyId, { type: 'user', id: ctx.actor.id }, text.slice(0, 500), now);
  }

  /** Shared by staff recording and the vendor's own confirmation. */
  async confirmIn(id: string, companyId: string, actor: Actor, note: string | null, now: Date): Promise<void> {
    const po = await this.db.transaction(async (tx) => {
      const row = await this.lock(tx, companyId, id);
      if (row.status !== 'sent') throw new FinanceError('NOT_SENT', 'Only an order the vendor was sent, and has not confirmed yet, can be confirmed.');
      await tx.update(purchaseOrders).set({ status: 'confirmed', confirmedAt: now, confirmedBy: actor.id, confirmationNote: note, updatedAt: now }).where(eq(purchaseOrders.id, id));
      await this.event(tx, actor, id, 'confirmed', 'sent', 'confirmed', { reason: note });
      return row;
    });
    if (actor.type === 'user' && note === null) await this.notify?.poConfirmed(po.vendorId, po.number ?? '');
  }

  async cancel(ctx: FinanceContext, id: string, reason: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the order is cancelled.');
    const d = await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      if (po.status === 'cancelled' || po.status === 'closed') throw new FinanceError('NOT_ALLOWED', `An order that is ${po.status} cannot be cancelled.`);
      const [moved] = await tx.select({ n: sql<number>`count(*)::int` }).from(purchaseOrderLines).where(and(eq(purchaseOrderLines.poId, id), sql`(${purchaseOrderLines.receivedQuantity} > 0 OR ${purchaseOrderLines.invoicedQuantity} > 0)`));
      if ((moved?.n ?? 0) > 0) throw new FinanceError('ALREADY_RECEIVED', 'Goods were received or invoiced against this order. Close it instead, with a reason.');
      const [advance] = await tx.select().from(vendorAdvancePayments).where(and(eq(vendorAdvancePayments.poId, id), inArray(vendorAdvancePayments.status, ['draft', 'pending_approval', 'approved', 'paid'])));
      if (advance?.status === 'paid') throw new FinanceError('ADVANCE_PAID', 'An advance was paid on this order. Get it refunded or applied first.');
      if (advance !== undefined) await tx.update(vendorAdvancePayments).set({ status: 'cancelled', decisionNote: 'The order was cancelled', updatedAt: now }).where(eq(vendorAdvancePayments.id, advance.id));
      await tx.update(purchaseOrders).set({ status: 'cancelled', cancelReason: text.slice(0, 500), closedAt: now, updatedAt: now }).where(eq(purchaseOrders.id, id));
      await tx.update(purchaseOrderAmendments).set({ status: 'withdrawn', decidedAt: now, decisionNote: 'The order was cancelled' }).where(and(eq(purchaseOrderAmendments.poId, id), eq(purchaseOrderAmendments.status, 'pending_approval')));
      await this.event(tx, ctx.actor, id, 'cancelled', po.status, 'cancelled', { reason: text.slice(0, 500) });
      return po;
    });
    if (d.sentAt !== null) await this.notify?.poCancelled(d.vendorId, d.number ?? '', text.slice(0, 500));
  }

  /** Force-closes an order that will not be completed (short delivery, no more wanted). */
  async close(ctx: FinanceContext, id: string, reason: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(reason);
    if (!has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the order is closed.');
    await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      if (!(['confirmed', 'sent', 'partially_received', 'received', 'partially_invoiced', 'invoiced'] as PurchaseOrderStatus[]).includes(po.status)) throw new FinanceError('NOT_ALLOWED', 'Only an order that has gone to the vendor can be closed.');
      await tx.update(purchaseOrders).set({ status: 'closed', closedAt: now, updatedAt: now }).where(eq(purchaseOrders.id, id));
      await this.event(tx, ctx.actor, id, 'closed', po.status, 'closed', { reason: text.slice(0, 500) });
    });
  }

  // ── Amendments ───────────────────────────────────────────────────────────────────────────────

  /**
   * Proposes a change to a released order. A change that raises no price and no value beyond the tolerance applies at once and goes to
   * the vendor to confirm again; anything else waits for someone else to approve it. Quantities cannot go below what was received.
   */
  async amend(ctx: FinanceContext, id: string, input: AmendInput, mayFlagAdvance: boolean, now: Date = new Date()): Promise<{ applied: boolean; version: number | null }> {
    const reason = trimToNull(input.reason);
    if (!has(reason)) throw new FinanceError('NOTE_REQUIRED', 'Say why the order changes.');
    this.checkLines(input.lines);
    const settings = await this.settings(ctx.companyId);
    const result = await this.db.transaction(async (tx) => {
      const po = await this.lock(tx, ctx.companyId, id);
      const resolved = await this.resolveLines(tx, input.lines, id);
      if (!RELEASED.includes(po.status)) throw new FinanceError('NOT_ALLOWED', 'Only an approved, sent or confirmed order can be amended. A draft is simply edited.');
      if (input.header.requiresAdvancePayment !== po.requiresAdvancePayment && !mayFlagAdvance) throw new FinanceError('NOT_ALLOWED', 'Only someone allowed to flag advance payments can change that setting.');
      const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id)).orderBy(asc(purchaseOrderLines.position));
      for (const l of lines) {
        const kept = resolved.find((x) => x.id === l.id);
        if (Number(l.receivedQuantity) > 0 || Number(l.invoicedQuantity) > 0) {
          if (kept === undefined) throw new FinanceError('ALREADY_RECEIVED', `“${l.description}” was received or invoiced, so it cannot be removed.`);
          if (kept.unit.trim().toLowerCase() !== l.unit.trim().toLowerCase()) throw new FinanceError('ALREADY_RECEIVED', `“${l.description}” was received or invoiced in ${l.unit}, so its unit cannot change. Cancel what is left and add a new line instead.`);
          if (Number(kept.quantity) < Math.max(Number(l.receivedQuantity), Number(l.invoicedQuantity))) throw new FinanceError('ALREADY_RECEIVED', `“${l.description}”: ${l.receivedQuantity} was already received, so the quantity cannot go below that.`);
        }
      }
      if (po.contractId !== null) {
        const used = await contractUsage(tx, po.contractId, po.id);
        const contractLines = await tx.select().from(vendorContractLines).where(eq(vendorContractLines.contractId, po.contractId));
        for (const l of resolved) {
          const mine = l.id === undefined ? undefined : lines.find((x) => x.id === l.id);
          if (mine?.contractLineId === null || mine === undefined) throw new FinanceError('FROM_CONTRACT', 'An order called off a contract cannot get lines that are not on the contract.');
          if (Number(l.unitPrice) !== Number(mine.unitPrice) || Number(l.discountPercent === '' ? '0' : l.discountPercent) !== Number(mine.discountPercent) || Number(l.taxRate === '' ? '0' : l.taxRate) !== Number(mine.taxRate)) throw new FinanceError('FROM_CONTRACT', `“${mine.description}” is at the contract’s price, which an order cannot change.`);
          const cl = contractLines.find((x) => x.id === mine.contractLineId);
          const stillUsed = (used.perLine.get(mine.contractLineId) ?? 0) + Number(l.quantity) - Number(mine.cancelledQuantity);
          if (cl?.maxQuantity != null && Math.round(stillUsed * 1000) > Math.round(Number(cl.maxQuantity) * 1000)) throw new FinanceError('OVER_CONTRACT', `“${mine.description}”: that is more than the contract allows (${cl.maxQuantity}).`);
        }
        if (lines.some((x) => !resolved.some((l) => l.id === x.id))) throw new FinanceError('FROM_CONTRACT', 'A line of an order called off a contract cannot be removed. Cancel its quantity instead.');
        const [ceiling] = await tx.select({ max: vendorContracts.maxValue }).from(vendorContracts).where(eq(vendorContracts.id, po.contractId));
        if (ceiling?.max != null && used.valueCents + orderTotals(resolved).total > toCents(ceiling.max)) throw new FinanceError('OVER_CONTRACT', 'With this change the order would take more than the contract’s ceiling allows.');
      }
      const totals = orderTotals(resolved);
      const before = this.snapshot(po, lines);
      const after: Snapshot & Record<string, unknown> = {
        total: toMoney(totals.total),
        expectedDate: trimToNull(input.header.expectedDate),
        paymentTerms: trimToNull(input.header.paymentTerms),
        deliveryTerms: trimToNull(input.header.deliveryTerms),
        requiresAdvancePayment: input.header.requiresAdvancePayment,
        lines: resolved.map((l) => ({ description: l.description.trim(), quantity: l.quantity.trim(), unit: l.unit.trim(), unitPrice: l.unitPrice.trim(), discountPercent: l.discountPercent.trim() === '' ? '0' : l.discountPercent.trim(), taxRate: l.taxRate.trim() === '' ? '0' : l.taxRate.trim(), expectedDate: trimToNull(l.expectedDate) })),
      };
      // An order written with the wrong size for a unit (a crate kept as one piece) is put right by an amendment even when no word or figure of it changes.
      const sizeCorrected = resolved.some((l) => {
        const mine = l.id === undefined ? undefined : lines.find((x) => x.id === l.id);
        return mine !== undefined && Math.abs(Number(mine.unitSize) - Number(l.unitSize ?? '1')) > 1e-9;
      });
      if (describeChanges(before, after).length === 0 && trimToNull(input.header.notesToVendor) === po.notesToVendor && !sizeCorrected) throw new FinanceError('NO_CHANGE', 'Nothing changed.');
      const needs = amendmentNeedsApproval(before, after, Number(settings.amendmentTolerancePercent));
      const proposed = { header: input.header, lines: resolved, snapshot: after, previousStatus: po.status };
      const [open] = await tx.select({ id: purchaseOrderAmendments.id }).from(purchaseOrderAmendments).where(and(eq(purchaseOrderAmendments.poId, id), eq(purchaseOrderAmendments.status, 'pending_approval')));
      if (open !== undefined) throw new FinanceError('PENDING', 'A change to this order is already waiting for approval. Decide it first.');
      const [row] = await tx.insert(purchaseOrderAmendments).values({ poId: id, status: needs ? 'pending_approval' : 'applied', reason: reason.slice(0, 500), proposed, needsApproval: needs, proposedBy: ctx.actor.id, decidedAt: needs ? null : now, decidedBy: needs ? null : ctx.actor.id }).returning({ id: purchaseOrderAmendments.id });
      if (row === undefined) throw new FinanceError('NOT_SAVED', 'The change could not be saved.');
      if (needs) {
        await tx.update(purchaseOrders).set({ status: 'amendment_pending', updatedAt: now }).where(eq(purchaseOrders.id, id));
        await this.event(tx, ctx.actor, id, 'amendment_proposed', po.status, 'amendment_pending', { reason: reason.slice(0, 500) });
        return { applied: false, version: null, notice: null, amendmentId: row.id };
      }
      const applied = await this.applyIn(tx, ctx.actor, po, proposed, row.id, reason, now);
      return { applied: true, version: applied.version, notice: applied, amendmentId: row.id };
    });
    // A change that needs approval is in the approvers' queue from this moment.
    if (!result.applied) await requestStep(this.db, { companyId: ctx.companyId, step: 'po.amend', documentId: result.amendmentId, actorId: ctx.actor.id });
    if (result.notice !== null) await this.notify?.poAmended(result.notice.vendorId, result.notice.number, result.notice.version, result.notice.changes, reason.slice(0, 500));
    return { applied: result.applied, version: result.version };
  }

  /** A change waiting for approval is taken back by the person who proposed it: the order is as it was, and the change is marked withdrawn. */
  async withdrawAmendmentIn(tx: Tx, amendmentId: string, now: Date = new Date()): Promise<void> {
    const [a] = await tx.select().from(purchaseOrderAmendments).where(eq(purchaseOrderAmendments.id, amendmentId)).for('update');
    if (a?.status !== 'pending_approval') return;
    const previous = (a.proposed.previousStatus as PurchaseOrderStatus | undefined) ?? 'approved';
    await tx.update(purchaseOrderAmendments).set({ status: 'withdrawn', decidedAt: now, decisionNote: 'Recalled by the person who proposed it.' }).where(eq(purchaseOrderAmendments.id, amendmentId));
    await tx.update(purchaseOrders).set({ status: previous, updatedAt: now }).where(eq(purchaseOrders.id, a.poId));
    await this.event(tx, { type: 'user', id: a.proposedBy }, a.poId, 'amendment_withdrawn', 'amendment_pending', previous, { reason: 'Recalled by the person who proposed it.' });
  }

  private async applyIn(tx: Tx, actor: Actor, po: PurchaseOrderRow, proposed: Record<string, unknown>, amendmentId: string, reason: string, now: Date) {
    const header = proposed.header as AmendInput['header'];
    const inLines = proposed.lines as (PoLineForm & { id?: string })[];
    const after = proposed.snapshot as Snapshot;
    const previousStatus = proposed.previousStatus as PurchaseOrderStatus;
    const totals = orderTotals(inLines);
    const old = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, po.id)).orderBy(asc(purchaseOrderLines.position));
    const before = this.snapshot(po, old);
    await tx.execute(sql`SELECT set_config('qsell.po_amend', 'on', true)`);
    const keepIds = inLines.flatMap((l) => (l.id === undefined ? [] : [l.id]));
    for (const o of old) if (!keepIds.includes(o.id)) await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.id, o.id));
    for (const [i, l] of inLines.entries()) {
      const row = this.lineRows(po.id, [l])[0];
      if (row === undefined) continue;
      if (l.id !== undefined && old.some((o) => o.id === l.id)) await tx.update(purchaseOrderLines).set({ ...row, position: i }).where(eq(purchaseOrderLines.id, l.id));
      else await tx.insert(purchaseOrderLines).values({ ...row, position: i });
    }
    const version = po.version + 1;
    const status: PurchaseOrderStatus = previousStatus === 'approved' ? 'approved' : 'sent';
    await tx.update(purchaseOrders).set({
      version, status, total: toMoney(totals.total), subtotal: toMoney(totals.subtotal), taxTotal: toMoney(totals.tax),
      expectedDate: trimToNull(header.expectedDate), paymentTerms: trimToNull(header.paymentTerms), deliveryTerms: trimToNull(header.deliveryTerms), notesToVendor: trimToNull(header.notesToVendor), requiresAdvancePayment: header.requiresAdvancePayment,
      // The vendor must confirm again; the sent date is kept.
      confirmedAt: null, confirmedBy: null, confirmationNote: null, updatedAt: now,
    }).where(eq(purchaseOrders.id, po.id));
    const updated = (await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)))[0] ?? po;
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, po.id)).orderBy(asc(purchaseOrderLines.position));
    await tx.insert(purchaseOrderVersions).values({ poId: po.id, version, snapshot: this.snapshot(updated, lines), reason: reason.slice(0, 500), createdBy: actor.id });
    await tx.update(purchaseOrderAmendments).set({ status: 'applied', appliedVersion: version, decidedAt: now, decidedBy: actor.id }).where(eq(purchaseOrderAmendments.id, amendmentId));
    await this.event(tx, actor, po.id, 'amended', po.status, status, { reason: reason.slice(0, 500), data: { version } });
    return { version, vendorId: po.vendorId, number: po.number ?? '', changes: describeChanges(before, after) };
  }

  /** Someone other than the proposer decides a change that needed approval. */
  async decideAmendment(ctx: FinanceContext, amendmentId: string, approve: boolean, note: string, now: Date = new Date()): Promise<void> {
    const text = trimToNull(note);
    if (!approve && !has(text)) throw new FinanceError('NOTE_REQUIRED', 'Say why the change is refused.');
    const via = approve ? await gateStep(this.db, { companyId: ctx.companyId, step: 'po.amend', documentId: amendmentId, actorId: ctx.actor.id }, (m) => new FinanceError('WAITING_APPROVAL', m)) : ({ state: 'fixed' } as const);
    const result = await this.db.transaction(async (tx) => {
      const [a] = await tx.select({ a: purchaseOrderAmendments, companyId: purchaseOrders.companyId }).from(purchaseOrderAmendments).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderAmendments.poId)).where(eq(purchaseOrderAmendments.id, amendmentId)).for('update', { of: purchaseOrderAmendments });
      if (a?.companyId !== ctx.companyId) throw new FinanceError('NOT_FOUND', 'That change does not exist.');
      if (a.a.status !== 'pending_approval') throw new FinanceError('NOT_PENDING', 'That change is not waiting for a decision.');
      if (a.a.proposedBy === ctx.actor.id && via.state !== 'approved' && !(await isRelaxed(tx, ctx.companyId, 'po_amendment_proposer_decides'))) throw new FinanceError('FOUR_EYES', refusalText('proposed this change', 'decide', 'purchasing'));
      await consumeStep(tx, via, ctx.actor.id);
      const po = await this.lock(tx, ctx.companyId, a.a.poId);
      const previous = (a.a.proposed.previousStatus as PurchaseOrderStatus | undefined) ?? 'approved';
      if (!approve) {
        await tx.update(purchaseOrderAmendments).set({ status: 'rejected', decidedBy: ctx.actor.id, decidedAt: now, decisionNote: (text ?? '').slice(0, 500) }).where(eq(purchaseOrderAmendments.id, amendmentId));
        await tx.update(purchaseOrders).set({ status: previous, updatedAt: now }).where(eq(purchaseOrders.id, po.id));
        await this.event(tx, ctx.actor, po.id, 'amendment_refused', 'amendment_pending', previous, { reason: text });
        return null;
      }
      return await this.applyIn(tx, ctx.actor, po, a.a.proposed, amendmentId, a.a.reason, now);
    });
    if (result !== null) {
      const [row] = await this.db.select({ reason: purchaseOrderAmendments.reason }).from(purchaseOrderAmendments).where(eq(purchaseOrderAmendments.id, amendmentId));
      await this.notify?.poAmended(result.vendorId, result.number, result.version, result.changes, row?.reason ?? '');
    }
  }

  // ── Reading ──────────────────────────────────────────────────────────────────────────────────

  async list(companyId: string, f: PoListFilter = {}) {
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 100);
    const conds = [eq(purchaseOrders.companyId, companyId)];
    if (has(f.status)) conds.push(eq(purchaseOrders.status, f.status as PurchaseOrderStatus));
    if (has(f.vendorId)) conds.push(eq(purchaseOrders.vendorId, f.vendorId));
    if (f.before) conds.push(sql`(${purchaseOrders.createdAt}::text, ${purchaseOrders.id}::text) < (${f.before.createdAt}, ${f.before.id})`);
    const found = await this.db
      .select({ po: purchaseOrders, vendor: vendors.legalName, stamp: sql<string>`${purchaseOrders.createdAt}::text` })
      .from(purchaseOrders)
      .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
      .where(and(...conds))
      .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
      .limit(limit + 1);
    const page = found.slice(0, limit);
    const last = page.at(-1);
    return { rows: page.map((x) => ({ ...x.po, vendorName: x.vendor })), next: found.length > limit && last !== undefined ? { createdAt: last.stamp, id: last.po.id } : null };
  }

  /** An order with its details. `lines` limits how many lines come with it (an order may hold ten thousand; a screen reads them a page at a time). */
  async get(companyId: string, id: string, opts: { lines?: number } = {}) {
    const [head] = await this.db
      .select({ po: purchaseOrders, vendor: vendors.legalName, vendorNumber: vendors.number, category: procurementCategories.name, rfqNumber: rfqs.number })
      .from(purchaseOrders)
      .innerJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
      .innerJoin(procurementCategories, eq(procurementCategories.id, purchaseOrders.categoryId))
      .leftJoin(rfqs, eq(rfqs.id, purchaseOrders.rfqId))
      .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.id, id)));
    if (head === undefined) return null;
    const [lines, versions, amendments, events, advances, [counts]] = await Promise.all([
      this.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id)).orderBy(asc(purchaseOrderLines.position)).limit(opts.lines ?? DOCUMENT_LINES_MAX),
      this.db.select().from(purchaseOrderVersions).where(eq(purchaseOrderVersions.poId, id)).orderBy(desc(purchaseOrderVersions.version)),
      this.db.select().from(purchaseOrderAmendments).where(eq(purchaseOrderAmendments.poId, id)).orderBy(desc(purchaseOrderAmendments.createdAt)),
      this.db.select().from(purchaseOrderEvents).where(eq(purchaseOrderEvents.poId, id)).orderBy(desc(purchaseOrderEvents.id)).limit(100),
      this.db.select().from(vendorAdvancePayments).where(eq(vendorAdvancePayments.poId, id)).orderBy(desc(vendorAdvancePayments.createdAt)),
      this.db.select({ n: sql<number>`count(*)::int`, ordered: sql<string>`coalesce(sum(quantity), 0)`, received: sql<string>`coalesce(sum(received_quantity), 0)`, invoiced: sql<string>`coalesce(sum(invoiced_quantity), 0)` }).from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, id)),
    ]);
    const productIds = lines.flatMap((l) => (l.productId === null ? [] : [l.productId]));
    const names = productIds.length === 0 ? [] : await this.db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds));
    const taxIds = [...new Set(lines.flatMap((l) => (l.taxCategoryId === null ? [] : [l.taxCategoryId])))];
    const taxNames = taxIds.length === 0 ? [] : await this.db.select({ id: taxCategories.id, name: taxCategories.name }).from(taxCategories).where(inArray(taxCategories.id, taxIds));
    const advanceDetails = await this.advanceDetails(advances);
    return { lineCount: counts?.n ?? 0, advanceDetails, progress: { ordered: Number(counts?.ordered ?? 0), received: Number(counts?.received ?? 0), invoiced: Number(counts?.invoiced ?? 0) }, po: head.po, vendorName: head.vendor, vendorNumber: head.vendorNumber, categoryName: head.category, rfqNumber: head.rfqNumber, lines: lines.map((l) => ({ ...l, productName: names.find((n) => n.id === l.productId)?.name ?? null, taxName: taxNames.find((n) => n.id === l.taxCategoryId)?.name ?? null })), versions, amendments, events, advances };
  }

  /** For each advance: the account it pays into, the voucher that paid it and how much of it has been set against invoices. Three reads however many advances. */
  private async advanceDetails(advances: { id: string; amount: string; bankAccountId: string | null; voucherId: string | null; createdBy: string | null; approvedBy: string | null }[]) {
    const bankIds = advances.flatMap((a) => (a.bankAccountId === null ? [] : [a.bankAccountId]));
    const voucherIds = advances.flatMap((a) => (a.voucherId === null ? [] : [a.voucherId]));
    const [banks, vouchers] = await Promise.all([
      bankIds.length === 0 ? [] : this.db.select({ id: vendorBankAccounts.id, bankName: vendorBankAccounts.bankName, accountName: vendorBankAccounts.accountName, last4: vendorBankAccounts.accountLast4, kind: vendorBankAccounts.kind }).from(vendorBankAccounts).where(inArray(vendorBankAccounts.id, bankIds)),
      voucherIds.length === 0 ? [] : this.db.select({ id: vendorPaymentVouchers.id, number: vendorPaymentVouchers.number, ledgerEntryId: vendorPaymentVouchers.ledgerEntryId, paidOn: vendorPaymentVouchers.paidOn }).from(vendorPaymentVouchers).where(inArray(vendorPaymentVouchers.id, voucherIds)),
    ]);
    const peopleIds = [...new Set(advances.flatMap((a) => [a.createdBy, a.approvedBy]).filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x)))];
    const people = peopleIds.length === 0 ? [] : await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, peopleIds));
    const nameOf = (id: string | null): string | null => people.find((x) => x.id === id)?.name ?? null;
    const entryIds = vouchers.flatMap((v) => (v.ledgerEntryId === null ? [] : [v.ledgerEntryId]));
    const entries = entryIds.length === 0 ? [] : await this.db.select({ id: vendorLedgerEntries.id, remaining: vendorLedgerEntries.remainingAmount }).from(vendorLedgerEntries).where(inArray(vendorLedgerEntries.id, entryIds));
    return new Map(advances.map((a) => {
      const voucher = vouchers.find((v) => v.id === a.voucherId);
      const entry = entries.find((e) => e.id === voucher?.ledgerEntryId);
      // The advance is a credit in the vendor's ledger: what is left of it is the (negative) remaining amount.
      const open = entry === undefined ? Number(a.amount) : Math.min(Number(a.amount), Math.max(0, -Number(entry.remaining)));
      return [a.id, { writtenBy: nameOf(a.createdBy), approvedBy: nameOf(a.approvedBy), bank: banks.find((b) => b.id === a.bankAccountId) ?? null, voucher: voucher === undefined ? null : { id: voucher.id, number: voucher.number, paidOn: voucher.paidOn }, used: entry === undefined ? '0.00' : (Number(a.amount) - open).toFixed(2) }] as const;
    }));
  }

  /** Orders still to be made from an awarded request: the awarded vendors with no order yet. */
  async toMake(companyId: string, rfqId: string) {
    const rows = await this.db.execute<{ vendor_id: string; name: string; lines: number; order_id: string | null }>(sql`
      SELECT a.vendor_id, v.legal_name AS name, count(*)::int AS lines,
        (SELECT p.id FROM purchase_orders p WHERE p.rfq_id = a.rfq_id AND p.vendor_id = a.vendor_id AND p.status <> 'cancelled' LIMIT 1) AS order_id
      FROM rfq_awards a JOIN vendors v ON v.id = a.vendor_id JOIN rfqs r ON r.id = a.rfq_id
      WHERE a.rfq_id = ${rfqId}::uuid AND r.company_id = ${companyId}::uuid GROUP BY a.rfq_id, a.vendor_id, v.legal_name ORDER BY v.legal_name`);
    return [...rows].map((r) => ({ vendorId: r.vendor_id, name: r.name, lines: r.lines, orderId: r.order_id }));
  }
}

function required<T>(v: T | undefined): T {
  if (v === undefined) throw new FinanceError('NOT_FOUND', 'Missing record.');
  return v;
}
