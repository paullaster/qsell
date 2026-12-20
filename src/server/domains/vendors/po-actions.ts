'use server';

import { vendorApprovals } from './approval-gate';
import { drizzleDb } from '@/server/db/drizzle/client';
import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { emptyPoHeader, emptyPoLine, type PoHeaderForm, type PoLineForm } from '@/lib/purchase-order';
import { has } from '@/lib/values';
import { and, eq } from 'drizzle-orm';
import { currencies, itemVendors, products, taxCategories, vendors } from '@/server/db/drizzle/schema';
import { unitsOfItem } from './po-units';
import { PoLinesService, type PoSelector } from './po-lines-service';
import type { ImportRow } from '@/lib/line-import';
import { BULK_MAX, BULK_STEPS, isBulkStep, runBulkStep } from './po-bulk';
import { CatalogService } from '@/server/domains/catalog/service';
import type { CatalogueProduct } from '@/lib/catalogue-entry';
import { listPurchaseOrders, purchaseOrderTotals } from './po-register';
import { readPoFilter } from '@/lib/po-register';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

const headerOf = (raw: unknown): PoHeaderForm => {
  const f = obj(raw);
  const base = emptyPoHeader(businessDate());
  return {
    vendorId: str(f.vendorId, 40) === '' ? '' : id(f.vendorId),
    categoryId: str(f.categoryId, 40) === '' ? '' : id(f.categoryId),
    orderDate: str(f.orderDate, 12) === '' ? base.orderDate : str(f.orderDate, 12),
    expectedDate: str(f.expectedDate, 12),
    currency: str(f.currency, 5),
    paymentTerms: str(f.paymentTerms, 500),
    deliveryTerms: str(f.deliveryTerms, 500),
    notesToVendor: str(f.notesToVendor, 3000),
    internalNotes: str(f.internalNotes, 3000),
    requiresAdvancePayment: f.requiresAdvancePayment === true,
    noRfqReason: str(f.noRfqReason, 500),
  };
};

const linesOf = (raw: unknown): (PoLineForm & { id?: string })[] =>
  (Array.isArray(raw) ? raw.slice(0, 501) : []).map((x) => {
    const l = obj(x);
    const base = emptyPoLine();
    const line: PoLineForm & { id?: string } = {
      productId: str(l.productId, 80),
      description: str(l.description, 400),
      specification: str(l.specification, 2000),
      quantity: str(l.quantity, 20),
      unit: str(l.unit, 30) === '' ? base.unit : str(l.unit, 30),
      unitPrice: str(l.unitPrice, 20),
      discountPercent: str(l.discountPercent, 8),
      // The screen sends the tax it chose, not a rate; a rate from anywhere else must be one of the company's taxes (checked on save).
      taxRate: str(l.taxRate, 8),
      taxCategoryId: str(l.taxCategoryId, 80),
      discountAmount: str(l.discountAmount, 14),
      expectedDate: str(l.expectedDate, 12),
    };
    if (typeof l.id === 'string' && UUID.test(l.id)) line.id = l.id;
    return line;
  });

export async function poListAction(filter: { status?: string; before?: { createdAt: string; id: string } | null } = {}) {
  return await run('purchase_orders:read', { surface: 'po/list', action: 'view' }, async (ctx) => {
    const before = filter.before !== undefined && filter.before !== null && UUID.test(filter.before.id) && filter.before.createdAt.length <= 40 ? filter.before : null;
    const page = await getContainer().purchaseOrders.list(ctx.companyId, { status: has(filter.status) ? str(filter.status, 30) : undefined, before });
    return {
      rows: page.rows.map((r) => ({ id: r.id, number: r.number, status: r.status, vendorName: r.vendorName, total: r.total, currency: r.currency, version: r.version, createdAt: r.createdAt.toISOString() })),
      next: page.next,
      can: { create: await canPermission('purchase_orders:create') },
    };
  });
}

/**
 * The purchase order register: a page of orders for what was asked (the request is untrusted and read again here), each page with the cursor for the next.
 */
export async function poRegisterAction(input: unknown) {
  return await run('purchase_orders:read', { surface: 'po/register', action: 'view' }, async (ctx) => {
    const raw = obj(input);
    const filter = readPoFilter(raw);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const today = businessDate();
    const page = await listPurchaseOrders(drizzleDb, ctx.companyId, filter, ctx.actor.id ?? '', today, cursor);
    const [create, exportFiles, approve, release, cancel] = await Promise.all([canPermission('purchase_orders:create'), canPermission('reports:export'), canPermission('purchase_orders:approve'), canPermission('purchase_orders:release'), canPermission('purchase_orders:cancel')]);
    return { rows: page.rows, nextCursor: page.next, can: { create, export: exportFiles, approve, release, cancel }, today };
  });
}

/** The figures over everything a register request matches: how many orders, what they come to in each currency, how many are late or waiting. */
export async function poRegisterTotalsAction(input: unknown) {
  return await run('purchase_orders:read', { surface: 'po/register', action: 'totals' }, async (ctx) => await purchaseOrderTotals(drizzleDb, ctx.companyId, readPoFilter(obj(input)), ctx.actor.id ?? '', businessDate()));
}

/** What a new order takes from the vendor chosen: its currency (the company's when it has none) and its payment terms. */
export async function poVendorDefaultsAction(vendorId: string) {
  return await run('purchase_orders:create', { surface: 'po/edit', action: 'vendor_defaults' }, async (ctx) => {
    const [v] = await drizzleDb.select({ currency: vendors.currency, days: vendors.paymentTermDays }).from(vendors).where(and(eq(vendors.companyId, ctx.companyId), eq(vendors.id, id(vendorId))));
    if (v === undefined) throw new FinanceError('NOT_FOUND', 'That vendor does not exist.');
    const [base] = await drizzleDb.select({ code: currencies.code }).from(currencies).where(eq(currencies.isBaseCurrency, true)).limit(1);
    const own = has(v.currency) ? v.currency : null;
    const [enabled] = own === null ? [] : await drizzleDb.select({ code: currencies.code }).from(currencies).where(and(eq(currencies.code, own), eq(currencies.isEnabled, true)));
    return { currency: enabled?.code ?? base?.code ?? null, paymentTerms: v.days === 0 ? 'Payment on delivery' : `${String(v.days)} days` };
  });
}

/** The tax a new line starts with: the company's usual one, when it is one that is added to a price. */
export async function poTaxDefaultAction() {
  return await run('purchase_orders:create', { surface: 'po/edit', action: 'tax_default' }, async () => {
    const [t] = await drizzleDb.select({ id: taxCategories.id, name: taxCategories.name, rate: taxCategories.rate }).from(taxCategories).where(and(eq(taxCategories.isDefault, true), eq(taxCategories.isActive, true), eq(taxCategories.isInclusive, false))).limit(1);
    return t === undefined ? null : { id: t.id, label: `${t.name} (${String(Number(t.rate))}%)`, rate: String(Number(t.rate)) };
  });
}

/** What an order line takes from the stock item chosen: its name, the unit it is counted in (an order in another unit cannot be received) and the price last paid to this vendor, else its cost. */
export async function poLineDefaultsAction(productId: string, vendorId: string) {
  return await run('purchase_orders:create', { surface: 'po/edit', action: 'line_defaults' }, async (ctx) => {
    const [p] = await drizzleDb.select({ name: products.name, cost: products.costPrice, taxId: products.taxCategoryId }).from(products).where(eq(products.id, str(productId, 60)));
    if (p === undefined) throw new FinanceError('NOT_FOUND', 'That item does not exist.');
    const units = (await unitsOfItem(drizzleDb, str(productId, 60))) ?? [];
    // The unit the item is usually bought in, else its own; the price is for one of that unit.
    const chosen = units.find((u) => u.usual) ?? units[0];
    const [paid] = UUID.test(vendorId) ? await drizzleDb.select({ cost: itemVendors.lastCost }).from(itemVendors).where(and(eq(itemVendors.companyId, ctx.companyId), eq(itemVendors.productId, str(productId, 60)), eq(itemVendors.vendorId, vendorId))) : [];
    const perOwn = paid?.cost !== null && paid?.cost !== undefined ? Number(paid.cost) : Number(p.cost);
    const price = perOwn * (chosen?.perBase ?? 1);
    // The item's own tax, else the company's usual one; either can be changed on the line.
    const [own] = p.taxId === null ? [] : await drizzleDb.select({ id: taxCategories.id, name: taxCategories.name, rate: taxCategories.rate }).from(taxCategories).where(and(eq(taxCategories.id, p.taxId), eq(taxCategories.isActive, true), eq(taxCategories.isInclusive, false)));
    return {
      description: p.name,
      unit: chosen?.code ?? '',
      perBase: String(chosen?.perBase ?? 1),
      unitPrice: price > 0 ? price.toFixed(2) : null,
      tax: own === undefined ? null : { id: own.id, label: `${own.name} (${String(Number(own.rate))}%)`, rate: String(Number(own.rate)) },
    };
  });
}

export async function poAction(poId: string) {
  return await run('purchase_orders:read', { surface: 'po/view', action: 'view' }, async (ctx) => {
    const container = getContainer();
    // The lines are not sent with the order unless there are few enough to change as a whole; they come a page at a time.
    const got = await container.purchaseOrders.get(ctx.companyId, id(poId), { lines: 500 });
    if (got === null) throw new FinanceError('NOT_FOUND', 'That purchase order does not exist.');
    const [create, approve, release, amend, flag, cancel, skip, override, advCreate, advApprove, settings] = await Promise.all([
      canPermission('purchase_orders:create'), canPermission('purchase_orders:approve'), canPermission('purchase_orders:release'), canPermission('purchase_orders:amend'), canPermission('purchase_orders:flag_advance'),
      canPermission('purchase_orders:cancel'), canPermission('purchase_orders:skip_rfq'), canPermission('purchase_orders:override_qualification'), canPermission('vendor_advance:create'), canPermission('vendor_advance:approve'),
      container.purchaseOrders.settings(ctx.companyId),
    ]);
    const p = got.po;
    const held = await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'vendor_po', [p.id]);
    const heldAdvances = await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'vendor_advance', got.advances.map((a) => a.id));
    const qualified = (await container.prequalLifecycle.qualificationOf(ctx.companyId, p.vendorId, p.categoryId, businessDate())) !== null;
    return {
      id: p.id,
      number: p.number,
      version: p.version,
      status: p.status,
      vendor: { id: p.vendorId, label: got.vendorName },
      vendorNumber: got.vendorNumber,
      category: { id: p.categoryId, label: got.categoryName },
      rfqId: p.rfqId,
      rfqNumber: got.rfqNumber,
      noRfq: p.noRfq,
      qualified,
      qualificationOverrideReason: p.qualificationOverrideReason,
      createdByMe: p.createdBy === ctx.actor.id,
      writerMayApprove: settings.writerMayApproveOrders,
      inWorkflow: held.has(p.id),
      form: {
        vendorId: p.vendorId,
        categoryId: p.categoryId,
        orderDate: p.orderDate,
        expectedDate: p.expectedDate ?? '',
        currency: p.currency,
        paymentTerms: p.paymentTerms ?? '',
        deliveryTerms: p.deliveryTerms ?? '',
        notesToVendor: p.notesToVendor ?? '',
        internalNotes: p.internalNotes ?? '',
        requiresAdvancePayment: p.requiresAdvancePayment,
        noRfqReason: p.noRfqReason ?? '',
      } satisfies PoHeaderForm,
      lineCount: got.lineCount,
      progress: got.progress,
      /** Few enough lines to change the order as a whole (an amendment). A longer order is changed a page at a time while it is a draft. */
      amendable: got.lineCount <= 500,
      totals: { subtotal: p.subtotal, tax: p.taxTotal, total: p.total },
      lines: got.lines.map((l) => ({ id: l.id, productId: l.productId ?? '', productLabel: l.productName ?? undefined, description: l.description, specification: l.specification ?? '', quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, unitSize: l.unitSize, discountAmount: l.discountAmount ?? '', taxRate: l.taxRate, taxCategoryId: l.taxCategoryId ?? '', taxName: l.taxName, expectedDate: l.expectedDate ?? '', received: l.receivedQuantity, invoiced: l.invoicedQuantity })),
      versions: got.versions.map((v) => ({ version: v.version, reason: v.reason, at: v.createdAt.toISOString() })),
      amendments: got.amendments.map((a) => ({ id: a.id, status: a.status, reason: a.reason, needsApproval: a.needsApproval, mine: a.proposedBy === ctx.actor.id, decisionNote: a.decisionNote, at: a.createdAt.toISOString() })),
      advances: got.advances.map((a) => { const d = got.advanceDetails.get(a.id); return { id: a.id, status: a.status, amount: a.amount, currency: a.currency, dueDate: a.dueDate, reason: a.reason, mine: a.createdBy === ctx.actor.id, inWorkflow: heldAdvances.has(a.id), decisionNote: a.decisionNote, createdAt: a.createdAt.toISOString(), approvedAt: a.approvedAt === null ? null : a.approvedAt.toISOString(), paidAt: a.paidAt === null ? null : a.paidAt.toISOString(), writtenBy: d?.writtenBy ?? null, approvedBy: d?.approvedBy ?? null, payTo: d?.bank ?? null, voucher: d?.voucher ?? null, used: d?.used ?? '0.00' }; }),
      events: got.events.map((e) => ({ id: String(e.id), event: e.event, reason: e.reasonText, at: e.createdAt.toISOString(), actor: e.actorType })),
      cancelReason: p.cancelReason,
      confirmationNote: p.confirmationNote,
      rfqRequiredAbove: settings.rfqRequiredAbove,
      can: { create, approve, release, amend, flag, cancel, skipRfq: skip, overrideQualification: override, advanceCreate: advCreate, advanceApprove: advApprove },
    };
  });
}

export async function savePoAction(poId: string | null, header: unknown, lines: unknown) {
  return await run('purchase_orders:create', { surface: 'po/edit', action: poId === null ? 'create' : 'update' }, async (ctx) => {
    return await getContainer().purchaseOrders.saveDraft(ctx, poId === null ? null : id(poId), headerOf(header), linesOf(lines), await canPermission('purchase_orders:flag_advance'));
  }, ['/admin/vendors/orders']);
}

export async function toMakeAction(rfqId: string) {
  return await run('purchase_orders:read', { surface: 'po/from-award', action: 'view' }, async (ctx) => await getContainer().purchaseOrders.toMake(ctx.companyId, id(rfqId)));
}

export async function makeOrderFromAwardAction(rfqId: string, vendorId: string) {
  return await run('purchase_orders:create', { surface: 'po/from-award', action: 'make' }, async (ctx) => await getContainer().purchaseOrders.createFromAward(ctx, id(rfqId), id(vendorId)), ['/admin/vendors/orders']);
}

export async function submitPoAction(poId: string, overrideReason: string) {
  return await run('purchase_orders:create', { surface: 'po/edit', action: 'submit' }, async (ctx) => {
    const [maySkipRfq, mayOverrideQualification] = await Promise.all([canPermission('purchase_orders:skip_rfq'), canPermission('purchase_orders:override_qualification')]);
    await getContainer().purchaseOrders.submit(ctx, id(poId), { maySkipRfq, mayOverrideQualification, overrideReason: str(overrideReason) });
  }, ['/admin/vendors/orders']);
}

export async function approvePoAction(poId: string) {
  return await run('purchase_orders:approve', { surface: 'po/edit', action: 'approve' }, async (ctx) => await getContainer().purchaseOrders.approve(ctx, id(poId)), ['/admin/vendors/orders']);
}

export async function rejectPoAction(poId: string, reason: string) {
  return await run('purchase_orders:approve', { surface: 'po/edit', action: 'reject' }, async (ctx) => {
    await getContainer().purchaseOrders.reject(ctx, id(poId), str(reason));
  }, ['/admin/vendors/orders']);
}

export async function reopenPoAction(poId: string, reason: string) {
  return await run('purchase_orders:cancel', { surface: 'po/edit', action: 'reopen' }, async (ctx) => {
    await getContainer().purchaseOrders.reopen(ctx, id(poId), str(reason));
  }, ['/admin/vendors/orders']);
}

export async function sendPoAction(poId: string) {
  return await run('purchase_orders:release', { surface: 'po/edit', action: 'send' }, async (ctx) => {
    await getContainer().purchaseOrders.send(ctx, id(poId));
  }, ['/admin/vendors/orders']);
}

export async function recordPoConfirmationAction(poId: string, note: string) {
  return await run('purchase_orders:release', { surface: 'po/edit', action: 'record_confirmation' }, async (ctx) => {
    await getContainer().purchaseOrders.recordConfirmation(ctx, id(poId), str(note));
  }, ['/admin/vendors/orders']);
}

export async function cancelPoAction(poId: string, reason: string) {
  return await run('purchase_orders:cancel', { surface: 'po/edit', action: 'cancel' }, async (ctx) => {
    await getContainer().purchaseOrders.cancel(ctx, id(poId), str(reason));
  }, ['/admin/vendors/orders']);
}

export async function closePoAction(poId: string, reason: string) {
  return await run('purchase_orders:cancel', { surface: 'po/edit', action: 'close' }, async (ctx) => {
    await getContainer().purchaseOrders.close(ctx, id(poId), str(reason));
  }, ['/admin/vendors/orders']);
}

export async function amendPoAction(poId: string, header: unknown, lines: unknown, reason: string) {
  return await run('purchase_orders:amend', { surface: 'po/edit', action: 'amend' }, async (ctx) => {
    const h = headerOf(header);
    return await getContainer().purchaseOrders.amend(ctx, id(poId), { header: { expectedDate: h.expectedDate, paymentTerms: h.paymentTerms, deliveryTerms: h.deliveryTerms, notesToVendor: h.notesToVendor, requiresAdvancePayment: h.requiresAdvancePayment }, lines: linesOf(lines), reason: str(reason) }, await canPermission('purchase_orders:flag_advance'));
  }, ['/admin/vendors/orders']);
}

export async function decideAmendmentAction(amendmentId: string, approve: boolean, note: string) {
  return await run('purchase_orders:approve', { surface: 'po/edit', action: approve ? 'amendment_approve' : 'amendment_refuse' }, async (ctx) => {
    await getContainer().purchaseOrders.decideAmendment(ctx, id(amendmentId), approve, str(note));
  }, ['/admin/vendors/orders']);
}

// ── Advance payment document ──────────────────────────────────────────────────────────────────

export async function createAdvanceAction(poId: string, input: unknown) {
  return await run('vendor_advance:create', { surface: 'po/advance', action: 'create' }, async (ctx) => {
    const i = obj(input);
    return await getContainer().advances.create(ctx, id(poId), { amount: str(i.amount, 20), dueDate: str(i.dueDate, 12), reason: str(i.reason) });
  });
}

export async function submitAdvanceAction(advanceId: string) {
  return await run('vendor_advance:create', { surface: 'po/advance', action: 'submit' }, async (ctx) => {
    await getContainer().advances.submit(ctx, id(advanceId));
  });
}

export async function approveAdvanceAction(advanceId: string) {
  return await run('vendor_advance:approve', { surface: 'po/advance', action: 'approve' }, async (ctx) => {
    await getContainer().advances.approve(ctx, id(advanceId));
  });
}

export async function rejectAdvanceAction(advanceId: string, reason: string) {
  return await run('vendor_advance:approve', { surface: 'po/advance', action: 'reject' }, async (ctx) => {
    await getContainer().advances.reject(ctx, id(advanceId), str(reason));
  });
}

export async function cancelAdvanceAction(advanceId: string, reason: string) {
  return await run('vendor_advance:create', { surface: 'po/advance', action: 'cancel' }, async (ctx) => {
    await getContainer().advances.cancel(ctx, id(advanceId), str(reason));
  });
}

// ── Settings ──────────────────────────────────────────────────────────────────────────────────

export async function vendorSettingsAction() {
  return await run('vendor_settings:manage', { surface: 'vendors/settings', action: 'view' }, async (ctx) => {
    const s = await getContainer().purchaseOrders.settings(ctx.companyId);
    const account = s.inputTaxAccountId === null ? null : await getContainer().purchaseOrders.accountLabel(ctx.companyId, s.inputTaxAccountId);
    return {
      rfqRequiredAbove: s.rfqRequiredAbove ?? '',
      amendmentTolerancePercent: s.amendmentTolerancePercent,
      receiptTolerancePercent: s.receiptTolerancePercent,
      inputTaxAccountId: s.inputTaxAccountId ?? '',
      inputTaxAccountLabel: account ?? '',
      invoicePriceTolerancePercent: s.invoicePriceTolerancePercent,
      invoicePriceToleranceAmount: s.invoicePriceToleranceAmount,
      invoiceQuantityTolerancePercent: s.invoiceQuantityTolerancePercent,
      paymentThreeEyesAbove: s.paymentThreeEyesAbove,
      paymentEvidenceAbove: s.paymentEvidenceAbove,
      paymentDuplicateDays: s.paymentDuplicateDays,
      watchDuplicateWindowDays: s.watchDuplicateWindowDays,
      watchNewVendorDays: s.watchNewVendorDays,
      watchNewVendorAmount: s.watchNewVendorAmount,
      holdFlaggedPayments: s.holdFlaggedPayments,
      requireEtimsForTax: s.requireEtimsForTax,
    };
  });
}

export async function saveVendorSettingsAction(input: unknown) {
  return await run('vendor_settings:manage', { surface: 'vendors/settings', action: 'save' }, async (ctx) => {
    const i = obj(input);
    await getContainer().purchaseOrders.saveSettings(ctx, { rfqRequiredAbove: str(i.rfqRequiredAbove, 20), amendmentTolerancePercent: str(i.amendmentTolerancePercent, 8), receiptTolerancePercent: str(i.receiptTolerancePercent, 8), inputTaxAccountId: str(i.inputTaxAccountId, 40), invoicePriceTolerancePercent: str(i.invoicePriceTolerancePercent, 8), invoicePriceToleranceAmount: str(i.invoicePriceToleranceAmount, 20), invoiceQuantityTolerancePercent: str(i.invoiceQuantityTolerancePercent, 8), paymentThreeEyesAbove: str(i.paymentThreeEyesAbove, 20), paymentEvidenceAbove: str(i.paymentEvidenceAbove, 20), paymentDuplicateDays: str(i.paymentDuplicateDays, 6), watchDuplicateWindowDays: str(i.watchDuplicateWindowDays, 6), watchNewVendorDays: str(i.watchNewVendorDays, 6), watchNewVendorAmount: str(i.watchNewVendorAmount, 20), holdFlaggedPayments: i.holdFlaggedPayments !== false, requireEtimsForTax: i.requireEtimsForTax === true });
  });
}

export async function purchaseApprovalRulesAction() {
  return await run('vendor_settings:manage', { surface: 'settings/purchases/approval', action: 'view' }, async (ctx) => {
    const s = await getContainer().purchaseOrders.settings(ctx.companyId);
    return { writerMayApproveOrders: s.writerMayApproveOrders };
  });
}

export async function savePurchaseApprovalRulesAction(input: unknown) {
  return await run('vendor_settings:manage', { surface: 'settings/purchases/approval', action: 'save' }, async (ctx) => {
    const i = obj(input);
    await getContainer().purchaseOrders.saveApprovalRules(ctx, { writerMayApproveOrders: i.writerMayApproveOrders === true });
  });
}

/**
 * The items an order can be for, as the catalogue and quick add on the order screen read them. The price shown beside an item is what it costs
 * (what is paid, not what it sells for); the server works out the real price of a line when the order is saved.
 */
export async function poCatalogueAction() {
  return await run('purchase_orders:create', { surface: 'po/edit', action: 'catalogue' }, async () => {
    const all = await CatalogService.getAllProducts();
    const products: CatalogueProduct[] = all
      .filter((p) => p.isActive)
      .slice(0, 20_000)
      .map((p) => ({
        id: p.id, sku: p.sku, stockCode: p.stockCode, name: p.name, category: p.category, brand: p.brand, isSellable: true,
        ...(p.costPrice > 0 ? { price: p.costPrice } : {}),
        costPrice: p.costPrice, taxRate: p.taxRate, isTaxInclusive: p.isTaxInclusive, stockQuantity: p.stockQuantity,
        reservedQuantity: p.reservedQuantity, imageUrl: p.imageUrl, baseUnitId: p.baseUnitId, baseUnitCode: p.baseUnitCode, baseUnitName: p.baseUnitName,
      }));
    return { products };
  });
}

/**
 * The same step on several orders at once: approve, send to the vendor, or cancel (with one reason). Each order goes through the same rules
 * as when it is done on its own screen; one order refused never stops the others, and every order's answer is returned in words.
 */
export async function poBulkAction(input: unknown) {
  const raw = obj(input);
  const step = isBulkStep(raw.action) ? raw.action : null;
  if (step === null) return { ok: false as const, error: 'That step is not one this list can take for several orders at once.' };
  return await run(BULK_STEPS[step].permission, { surface: 'po/register', action: `bulk_${step}` }, async (ctx) => {
    const ids = [...new Set((Array.isArray(raw.ids) ? raw.ids : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)))];
    if (ids.length === 0) throw new FinanceError('INVALID', 'Choose at least one order.');
    if (ids.length > BULK_MAX) throw new FinanceError('TOO_MANY', `Take at most ${String(BULK_MAX)} orders at a time.`);
    const reason = str(raw.reason, 500).trim();
    if (step === 'cancel' && reason === '') throw new FinanceError('INVALID', 'Say why the orders are cancelled.');
    const held = step === 'approve' ? await vendorApprovals.heldSet(drizzleDb, ctx.companyId, 'vendor_po', ids) : new Set<string>();
    const results = await runBulkStep(drizzleDb, getContainer().purchaseOrders, ctx, step, ids, reason, held);
    return { action: step, words: BULK_STEPS[step].words, results };
  }, ['/admin/vendors/orders']);
}

const poLines = () => new PoLinesService(drizzleDb, getContainer().purchaseOrders);

/** The details of an order only; its lines are written separately, a page at a time. */
export async function savePoHeaderAction(poId: string | null, header: unknown) {
  return await run('purchase_orders:create', { surface: 'po/edit', action: poId === null ? 'create' : 'update' }, async (ctx) => {
    return await getContainer().purchaseOrders.saveHeader(ctx, poId === null ? null : id(poId), headerOf(header), await canPermission('purchase_orders:flag_advance'));
  }, ['/admin/vendors/orders']);
}

/** A page of an order's lines (50 by default), optionally only those a search finds. */
export async function poLinesAction(poId: string, input: unknown) {
  return await run('purchase_orders:read', { surface: 'po/lines', action: 'view' }, async (ctx) => {
    const i = obj(input);
    return await poLines().page(ctx.companyId, id(poId), { query: str(i.query, 100), offset: Number.isFinite(Number(i.offset)) ? Number(i.offset) : 0, limit: Number.isFinite(Number(i.limit)) ? Number(i.limit) : 50 });
  });
}

/** Lines changed or added (500 at most in one call). Nothing is written unless every one is right; the answer names those that are not. */
export async function savePoLinesAction(poId: string, input: unknown) {
  return await run('purchase_orders:create', { surface: 'po/lines', action: 'save' }, async (ctx) => await poLines().upsert(ctx, id(poId), linesOf(input)), ['/admin/vendors/orders']);
}

export async function addPoItemsAction(poId: string, input: unknown) {
  return await run('purchase_orders:create', { surface: 'po/lines', action: 'add_items' }, async (ctx) => await poLines().addItems(ctx, id(poId), (Array.isArray(input) ? input.slice(0, 501) : []).map((x) => ({ productId: str(obj(x).productId, 80), quantity: str(obj(x).quantity, 20) }))), ['/admin/vendors/orders']);
}

/** Rows of a pasted list or a spreadsheet (2,000 at most in one call): code, quantity, and optionally price and unit. */
export async function importPoRowsAction(poId: string, input: unknown) {
  return await run('purchase_orders:create', { surface: 'po/lines', action: 'import' }, async (ctx) => {
    const rows: ImportRow[] = (Array.isArray(input) ? input.slice(0, 2001) : []).map((x) => ({ row: Number.isFinite(Number(obj(x).row)) ? Number(obj(x).row) : 0, code: str(obj(x).code, 80), quantity: str(obj(x).quantity, 20), price: str(obj(x).price, 20), unit: str(obj(x).unit, 24) }));
    return await poLines().importRows(ctx, id(poId), rows);
  }, ['/admin/vendors/orders']);
}

const poSelector = (raw: unknown): PoSelector => {
  const o = obj(raw);
  if (Array.isArray(o.ids)) return { ids: o.ids.filter((x): x is string => typeof x === 'string').slice(0, 1001).map((x) => x.slice(0, 40)) };
  if (typeof o.query === 'string') return { query: o.query.slice(0, 100) };
  if (o.all === true) return { all: true };
  throw new FinanceError('INVALID', 'Say which lines.');
};

export async function removePoLinesAction(poId: string, selector: unknown) {
  return await run('purchase_orders:create', { surface: 'po/lines', action: 'remove' }, async (ctx) => await poLines().remove(ctx, id(poId), poSelector(selector)), ['/admin/vendors/orders']);
}

/** One change on many lines at once: the tax, a discount percentage, a unit, a price, a rise or fall of the price by a percentage, or the day the goods are wanted. */
export async function changePoLinesAction(poId: string, selector: unknown, patch: unknown) {
  return await run('purchase_orders:create', { surface: 'po/lines', action: 'change' }, async (ctx) => {
    const p = obj(patch);
    const pick = (k: string, max: number) => (typeof p[k] === 'string' ? { [k]: (p[k] as string).slice(0, max) } : {});
    return await poLines().change(ctx, id(poId), poSelector(selector), { ...pick('taxCategoryId', 40), ...pick('discountPercent', 10), ...pick('unit', 24), ...pick('unitPrice', 20), ...pick('priceChangePercent', 10), ...pick('expectedDate', 12) });
  }, ['/admin/vendors/orders']);
}
