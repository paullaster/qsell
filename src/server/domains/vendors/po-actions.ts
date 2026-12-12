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
  (Array.isArray(raw) ? raw.slice(0, 300) : []).map((x) => {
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
    const got = await container.purchaseOrders.get(ctx.companyId, id(poId));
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
      totals: { subtotal: p.subtotal, tax: p.taxTotal, total: p.total },
      lines: got.lines.map((l) => ({ id: l.id, productId: l.productId ?? '', productLabel: l.productName ?? undefined, description: l.description, specification: l.specification ?? '', quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, unitSize: l.unitSize, discountAmount: l.discountAmount ?? '', taxRate: l.taxRate, taxCategoryId: l.taxCategoryId ?? '', taxName: l.taxName, expectedDate: l.expectedDate ?? '', received: l.receivedQuantity, invoiced: l.invoicedQuantity })),
      versions: got.versions.map((v) => ({ version: v.version, reason: v.reason, at: v.createdAt.toISOString() })),
      amendments: got.amendments.map((a) => ({ id: a.id, status: a.status, reason: a.reason, needsApproval: a.needsApproval, mine: a.proposedBy === ctx.actor.id, decisionNote: a.decisionNote, at: a.createdAt.toISOString() })),
      advances: got.advances.map((a) => ({ id: a.id, status: a.status, amount: a.amount, currency: a.currency, dueDate: a.dueDate, reason: a.reason, mine: a.createdBy === ctx.actor.id, inWorkflow: heldAdvances.has(a.id), decisionNote: a.decisionNote })),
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
    await getContainer().purchaseOrders.saveSettings(ctx, { rfqRequiredAbove: str(i.rfqRequiredAbove, 20), amendmentTolerancePercent: str(i.amendmentTolerancePercent, 8), receiptTolerancePercent: str(i.receiptTolerancePercent, 8), inputTaxAccountId: str(i.inputTaxAccountId, 40), invoicePriceTolerancePercent: str(i.invoicePriceTolerancePercent, 8), invoicePriceToleranceAmount: str(i.invoicePriceToleranceAmount, 20), invoiceQuantityTolerancePercent: str(i.invoiceQuantityTolerancePercent, 8), paymentThreeEyesAbove: str(i.paymentThreeEyesAbove, 20), watchDuplicateWindowDays: str(i.watchDuplicateWindowDays, 6), watchNewVendorDays: str(i.watchNewVendorDays, 6), watchNewVendorAmount: str(i.watchNewVendorAmount, 20), holdFlaggedPayments: i.holdFlaggedPayments !== false, requireEtimsForTax: i.requireEtimsForTax === true });
  });
}
