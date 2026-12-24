'use server';

import { canPermission } from '@/server/domains/access-control/guard';
import { getContainer } from '@/server/di/container';
import { run } from '@/server/domains/finance/action-runner';
import { FinanceError } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { isLandedMethod, type LandedMethod } from '@/lib/landed-cost';
import { type RgnHeaderForm, type RgnLineForm } from '@/lib/rgn';
import { has } from '@/lib/values';
import { periodProblem } from '@/lib/vendor-performance';
import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { categories, products, stockLocations } from '@/server/db/drizzle/schema';
import { decodeCursor, encodeCursor } from '@/server/domains/lookups/request';
import { RgnLinesService, type RgnSelector } from '@/server/domains/vendors/rgn-lines-service';
import type { ImportRow } from '@/lib/line-import';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw new FinanceError('NOT_FOUND', 'That record does not exist.');
  return value;
};
const str = (value: unknown, max = 500): string => (typeof value === 'string' ? value.slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** Orders with goods still to come, soonest due first: where a delivery starts. `itemId` shows only the orders that still expect that item. */
export async function openOrdersForReceivingAction(input: unknown) {
  return await run('rgn:read', { surface: 'rgn/start', action: 'view' }, async (ctx) => {
    const i = obj(input);
    const cursor = typeof i.cursor === 'string' && i.cursor !== '' ? decodeCursor(i.cursor) : null;
    const itemId = str(i.itemId, 80);
    const groupId = str(i.group, 40);
    const from = groupId === '' ? null : await getContainer().rgns.root(ctx.companyId, id(groupId));
    const page = await getContainer().rgns.openOrders(ctx.companyId, { query: str(i.query, 80).trim(), ...(itemId === '' ? {} : { productId: itemId }), ...(from === null ? {} : { vendorId: from.vendorId }), after: cursor });
    const [item] = itemId === '' ? [] : await drizzleDb.select({ name: products.name }).from(products).where(eq(products.id, itemId)).limit(1);
    const [may, mayNoOrder] = await Promise.all([canPermission('rgn:create'), canPermission('rgn:no_order')]);
    const noOrder = mayNoOrder && (await getContainer().rgns.settings(ctx.companyId)).allowNoOrder;
    const coming = await getContainer().asns.openForOrders(ctx.companyId, page.rows.map((r) => r.id));
    return { rows: page.rows.map((r) => ({ ...r, onTheWay: (coming.get(r.id) ?? []).map((a) => ({ deliveryNoteNo: a.deliveryNoteNo, expectedOn: a.expectedOn })) })), nextCursor: page.next === null ? null : encodeCursor(page.next), itemName: item?.name ?? null, may, noOrder, from: from === null ? null : { number: from.number, deliveryNoteNo: from.deliveryNoteNo, vendorName: from.vendorName } };
  });
}

export async function rgnListAction(filter: { status?: string; before?: { createdAt: string; id: string } | null } = {}) {
  return await run('rgn:read', { surface: 'rgn/list', action: 'view' }, async (ctx) => {
    const before = filter.before !== undefined && filter.before !== null && UUID.test(filter.before.id) && filter.before.createdAt.length <= 40 ? filter.before : null;
    const page = await getContainer().rgns.list(ctx.companyId, { status: has(filter.status) ? str(filter.status, 20) : undefined, before });
    return {
      rows: page.rows.map((r) => ({ id: r.id, number: r.number, status: r.status, vendorName: r.vendorName, poNumber: r.poNumber, deliveryNoteNo: r.deliveryNoteNo, receivedDate: r.receivedDate })),
      next: page.next,
    };
  });
}

/** A note for editing or reading: the note (if any), and the order's lines with what is still to come. */
export async function rgnAction(rgnId: string | null, poId: string | null, groupId: string | null = null) {
  return await run('rgn:read', { surface: 'rgn/view', action: 'view' }, async (ctx) => {
    const container = getContainer();
    const note = rgnId === null ? null : await container.rgns.get(ctx.companyId, id(rgnId));
    if (rgnId !== null && note === null) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    const orderId = note?.rgn.poId ?? (poId === null ? null : id(poId));
    if (orderId === null) throw new FinanceError('NOT_FOUND', 'Choose the order the goods arrived against.');
    const out = await container.rgns.orderHead(ctx.companyId, orderId);
    const from = note !== null || groupId === null ? null : await container.rgns.root(ctx.companyId, id(groupId));
    if (from !== null && from.vendorId !== out.po.vendorId) throw new FinanceError('INVALID', 'That delivery is not from this order’s vendor.');
    const sameAs = note?.rgn.id ?? from?.id ?? null;
    const others = sameAs === null ? [] : await container.rgns.sameDelivery(ctx.companyId, sameAs);
    const siblings = from === null ? others : [{ id: from.id, number: from.number, status: 'posted', poNumber: null as string | null }, ...others];
    const [create, post, reverse] = await Promise.all([canPermission('rgn:create'), canPermission('rgn:post'), canPermission('rgn:reverse')]);
    const status = note?.rgn.status ?? 'draft';
    const draft = status === 'draft';
    const reasons = await container.rgns.reasons(ctx.companyId, { stopped: true });
    const mayApprove = await canPermission('rgn:approve');
    // A receiver who counts blind is not sent what was ordered, so it cannot be read from the page either.
    const blind = draft && out.settings.blindReceiving;
    const placeId = note?.rgn.locationId ?? out.place?.id ?? null;
    const [chosen] = placeId === null ? [] : await drizzleDb.select({ id: stockLocations.id, code: stockLocations.code, name: stockLocations.name, binMode: stockLocations.binMode }).from(stockLocations).where(eq(stockLocations.id, placeId)).limit(1);
    return {
      id: note?.rgn.id ?? null,
      number: note?.rgn.number ?? null,
      status: note?.rgn.status ?? 'draft',
      groupId: note?.rgn.groupId ?? from?.groupId ?? from?.id ?? null,
      sameDelivery: siblings,
      blind,
      today: businessDate(),
      reasons: reasons.map((r) => ({ code: r.code, name: r.name, disposition: r.disposition })),
      asns: draft ? (await container.asns.openForOrders(ctx.companyId, [out.po.id])).get(out.po.id) ?? [] : [],
      attachments: note === null ? [] : await container.rgns.attachments(note.rgn.id),
      rules: { coldChain: out.settings.temperatureLimitC !== null, photoRequired: out.settings.photoForRefusals, temperatureLimitC: out.settings.temperatureLimitC, overDeliveryAction: out.settings.overDeliveryAction, canHold: out.settings.quarantineLocationId !== null && out.place !== null, bonded: out.settings.bondedLocationId !== null && out.place !== null },
      charges: note === null ? { listed: [] as { kind: string; description: string; reference: string; amount: string; method: LandedMethod }[], made: [] as { id: string; number: string | null; status: string; kind: string; reference: string; amount: string }[] } : await container.rgns.charges(ctx.companyId, note.rgn.id),
      waiting: status === 'awaiting_approval' ? { reasons: (note?.rgn.approvalReasons ?? '').split('\n').filter((x) => x !== ''), by: note?.rgn.submittedBy ?? null, mayApprove, mustDiffer: out.settings.approverMustDiffer } : null,
      sentBack: status === 'draft' && (note?.rgn.approvalReasons ?? '').startsWith('Sent back: ') ? (note?.rgn.approvalReasons ?? '').slice(11) : null,
      ledgerOn: out.place !== null,
      place: chosen === undefined ? null : { id: chosen.id, label: `${chosen.code} · ${chosen.name}`, binMode: chosen.binMode },
      po: { id: out.po.id, number: out.po.number, status: out.po.status, vendorId: out.po.vendorId },
      vendorName: note?.vendorName ?? null,
      form: { receivedDate: note?.rgn.receivedDate ?? from?.receivedDate ?? businessDate(), deliveryNoteNo: note?.rgn.deliveryNoteNo ?? from?.deliveryNoteNo ?? '', vehicle: note?.rgn.vehicle ?? from?.vehicle ?? '', notes: note?.rgn.notes ?? '', temperatureC: note?.rgn.temperatureC ?? '', sealNo: note?.rgn.sealNo ?? '', locationId: note?.rgn.locationId ?? '' } satisfies RgnHeaderForm,
      reverseReason: note?.rgn.reverseReason ?? null,
      openLines: out.openLines,
      // The person who posted it sees the note for a few minutes after, however the page was reached or reloaded.
      justPosted: status === 'posted' && note?.rgn.postedBy === ctx.actor.id && note.rgn.postedAt !== null && Date.now() - note.rgn.postedAt.getTime() < 120_000,
      can: { create, post, reverse },
    };
  });
}

export async function saveRgnAction(rgnId: string | null, poId: string, header: unknown, lines: unknown, groupId: string | null = null, charges: unknown = []) {
  return await run('rgn:create', { surface: 'rgn/edit', action: rgnId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    const clean: RgnHeaderForm = { receivedDate: str(h.receivedDate, 12), deliveryNoteNo: str(h.deliveryNoteNo, 80), vehicle: str(h.vehicle, 80), notes: str(h.notes, 2000), temperatureC: str(h.temperatureC, 8), sealNo: str(h.sealNo, 60), locationId: str(h.locationId, 40) };
    const rows: RgnLineForm[] = (Array.isArray(lines) ? lines.slice(0, 300) : []).map((x) => {
      const l = obj(x);
      return { poLineId: id(l.poLineId), delivered: str(l.delivered, 20), rejected: str(l.rejected, 20), rejectReason: str(l.rejectReason, 30), held: str(l.held, 20), lotCode: str(l.lotCode, 60), madeOn: str(l.madeOn, 12), expiresOn: str(l.expiresOn, 12), supplierLot: str(l.supplierLot, 60), unitId: str(l.unitId, 40), binId: str(l.binId, 40), inBond: l.inBond === true, stamps: (Array.isArray(l.stamps) ? l.stamps.slice(0, 20) : []).map((x) => {
        const r = obj(x);
        return { prefix: str(r.prefix, 12), from: str(r.from, 20), to: str(r.to, 20) };
      }) };
    });
    return await getContainer().rgns.saveDraft(ctx, rgnId === null ? null : id(rgnId), id(poId), clean, rows, groupId === null || groupId === '' ? null : id(groupId), (Array.isArray(charges) ? charges.slice(0, 20) : []).map((x) => {
      const c = obj(x);
      return { kind: str(c.kind, 20), description: str(c.description, 200), reference: str(c.reference, 80), amount: str(c.amount, 20), method: isLandedMethod(c.method) ? c.method : 'value' as const };
    }));
  }, ['/admin/vendors/receipts']);
}

const rgnLines = () => new RgnLinesService(drizzleDb, getContainer().rgns);
const lineForm = (x: unknown): RgnLineForm => {
  const l = obj(x);
  return { poLineId: id(l.poLineId), delivered: str(l.delivered, 20), rejected: str(l.rejected, 20), rejectReason: str(l.rejectReason, 30), held: str(l.held, 20), lotCode: str(l.lotCode, 60), madeOn: str(l.madeOn, 12), expiresOn: str(l.expiresOn, 12), supplierLot: str(l.supplierLot, 60), unitId: str(l.unitId, 40), binId: str(l.binId, 40), inBond: l.inBond === true, stamps: (Array.isArray(l.stamps) ? l.stamps.slice(0, 20) : []).map((y) => {
    const r = obj(y);
    return { prefix: str(r.prefix, 12), from: str(r.from, 20), to: str(r.to, 20) };
  }) };
};
const rgnSelector = (raw: unknown): RgnSelector => {
  const o = obj(raw);
  if (Array.isArray(o.ids)) return { ids: o.ids.filter((x): x is string => typeof x === 'string').slice(0, 501).map((x) => x.slice(0, 40)) };
  if (typeof o.query === 'string') return { query: o.query.slice(0, 100) };
  if (o.all === true) return { all: true };
  throw new FinanceError('INVALID', 'Say which lines.');
};

/** The details and charges of a draft note, written without its lines. A new note is made here, once the delivery note number is known. */
export async function saveRgnHeaderAction(rgnId: string | null, poId: string, header: unknown, groupId: string | null = null, charges: unknown = []) {
  return await run('rgn:create', { surface: 'rgn/edit', action: rgnId === null ? 'create' : 'update' }, async (ctx) => {
    const h = obj(header);
    const clean: RgnHeaderForm = { receivedDate: str(h.receivedDate, 12), deliveryNoteNo: str(h.deliveryNoteNo, 80), vehicle: str(h.vehicle, 80), notes: str(h.notes, 2000), temperatureC: str(h.temperatureC, 8), sealNo: str(h.sealNo, 60), locationId: str(h.locationId, 40) };
    return await getContainer().rgns.saveHeader(ctx, rgnId === null ? null : id(rgnId), id(poId), clean, groupId === null || groupId === '' ? null : id(groupId), (Array.isArray(charges) ? charges.slice(0, 20) : []).map((x) => {
      const c = obj(x);
      return { kind: str(c.kind, 20), description: str(c.description, 200), reference: str(c.reference, 80), amount: str(c.amount, 20), method: isLandedMethod(c.method) ? c.method : 'value' as const };
    }));
  }, ['/admin/vendors/receipts']);
}

/** A page of a note's lines (50 by default), optionally only those a search finds. */
export async function rgnLinesAction(rgnId: string, input: unknown) {
  return await run('rgn:read', { surface: 'rgn/lines', action: 'view' }, async (ctx) => {
    const i = obj(input);
    return await rgnLines().page(ctx.companyId, id(rgnId), { query: str(i.query, 100), offset: Number.isFinite(Number(i.offset)) ? Number(i.offset) : 0, limit: Number.isFinite(Number(i.limit)) ? Number(i.limit) : 50 });
  });
}

/** Counted lines of a page (500 at most in one call). The answer names the lines that could not be kept. */
export async function saveRgnLinesAction(rgnId: string, input: unknown) {
  return await run('rgn:create', { surface: 'rgn/lines', action: 'save' }, async (ctx) => await rgnLines().save(ctx, id(rgnId), (Array.isArray(input) ? input.slice(0, 501) : []).map(lineForm)), ['/admin/vendors/receipts']);
}

/** A pasted list or a scan (2,000 rows at most in one call): item code and the quantity that arrived. */
export async function importRgnRowsAction(rgnId: string, input: unknown) {
  return await run('rgn:create', { surface: 'rgn/lines', action: 'import' }, async (ctx) => {
    const rows: ImportRow[] = (Array.isArray(input) ? input.slice(0, 2001) : []).map((x) => ({ row: Number.isFinite(Number(obj(x).row)) ? Number(obj(x).row) : 0, code: str(obj(x).code, 80), quantity: str(obj(x).quantity, 20), price: str(obj(x).price, 20), unit: str(obj(x).unit, 24) }));
    return await rgnLines().importRows(ctx, id(rgnId), rows);
  }, ['/admin/vendors/receipts']);
}

/** One step on many lines: everything still to come arrived, or nothing counted. */
export async function changeRgnLinesAction(rgnId: string, selector: unknown, patch: unknown) {
  return await run('rgn:create', { surface: 'rgn/lines', action: 'change' }, async (ctx) => {
    const mode = obj(patch).mode;
    if (mode !== 'as_ordered' && mode !== 'clear') throw new FinanceError('INVALID', 'That step is not one the lines can take.');
    return await rgnLines().change(ctx, id(rgnId), rgnSelector(selector), { mode });
  }, ['/admin/vendors/receipts']);
}

export async function rgnSummaryAction(rgnId: string) {
  return await run('rgn:read', { surface: 'rgn/lines', action: 'summary' }, async (ctx) => await rgnLines().summary(ctx.companyId, id(rgnId)));
}

/** What a scanned code stands for is added to the line of that item. */
export async function scanRgnAction(rgnId: string, productId: string, perBase: number) {
  return await run('rgn:create', { surface: 'rgn/lines', action: 'scan' }, async (ctx) => {
    if (!Number.isFinite(perBase) || perBase <= 0 || perBase > 1_000_000) throw new FinanceError('INVALID', 'That code does not stand for a quantity.');
    return { refused: await rgnLines().addScanned(ctx, id(rgnId), str(productId, 80), perBase) };
  }, ['/admin/vendors/receipts']);
}

/** The vendor's notice taken as a first count of the lines it lists. */
export async function fillRgnFromNoticeAction(rgnId: string, asnId: string) {
  return await run('rgn:create', { surface: 'rgn/lines', action: 'fill_from_notice' }, async (ctx) => {
    const note = await getContainer().rgns.get(ctx.companyId, id(rgnId));
    if (note === null) throw new FinanceError('NOT_FOUND', 'That received goods note does not exist.');
    const notice = (await getContainer().asns.openForOrders(ctx.companyId, [note.rgn.poId])).get(note.rgn.poId)?.find((a) => a.id === id(asnId));
    if (notice === undefined) throw new FinanceError('NOT_FOUND', 'That notice is no longer open.');
    return await rgnLines().fillFromNotice(ctx, id(rgnId), notice.lines);
  }, ['/admin/vendors/receipts']);
}

export async function postRgnAction(rgnId: string) {
  return await run('rgn:post', { surface: 'rgn/edit', action: 'post' }, async (ctx) => await getContainer().rgns.post(ctx, id(rgnId), { mayApprove: await canPermission('rgn:approve') }), ['/admin/vendors/receipts', '/admin/vendors/orders']);
}

/** Every note of one delivery is posted together, or none is. */
export async function postDeliveryAction(groupId: string) {
  return await run('rgn:post', { surface: 'rgn/edit', action: 'post_delivery' }, async (ctx) => await getContainer().rgns.postDelivery(ctx, id(groupId), { mayApprove: await canPermission('rgn:approve') }), ['/admin/vendors/receipts', '/admin/vendors/orders']);
}

/** A second person agrees to a note that was handed in, and it is posted. */
export async function approveRgnAction(rgnId: string) {
  return await run('rgn:approve', { surface: 'rgn/edit', action: 'approve' }, async (ctx) => await getContainer().rgns.approve(ctx, id(rgnId)), ['/admin/vendors/receipts', '/admin/vendors/orders']);
}

export async function sendBackRgnAction(rgnId: string, reason: string) {
  return await run('rgn:approve', { surface: 'rgn/edit', action: 'send_back' }, async (ctx) => {
    await getContainer().rgns.sendBack(ctx, id(rgnId), str(reason));
  }, ['/admin/vendors/receipts']);
}

export async function cancelRgnDraftAction(rgnId: string) {
  return await run('rgn:create', { surface: 'rgn/edit', action: 'cancel_draft' }, async (ctx) => {
    await getContainer().rgns.cancelDraft(ctx, id(rgnId));
  }, ['/admin/vendors/receipts']);
}

export async function reverseRgnAction(rgnId: string, reason: string) {
  return await run('rgn:reverse', { surface: 'rgn/edit', action: 'reverse' }, async (ctx) => {
    await getContainer().rgns.reverse(ctx, id(rgnId), str(reason));
  }, ['/admin/vendors/receipts', '/admin/vendors/orders']);
}

export async function notInvoicedAction() {
  return await run('rgn:read', { surface: 'rgn/report', action: 'not_invoiced' }, async (ctx) => await getContainer().rgns.notInvoiced(ctx.companyId, businessDate()));
}

export async function receivingSettingsAction() {
  return await run('vendor_settings:manage', { surface: 'rgn/settings', action: 'view' }, async (ctx) => {
    const c = getContainer();
    const s = await c.rgns.settings(ctx.companyId);
    const categoryNamed = async (categoryId: string | null) => {
      if (categoryId === null) return null;
      const [c] = await drizzleDb.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.id, categoryId)).limit(1);
      return c === undefined ? null : { id: c.id, label: c.name };
    };
    const named = async (placeId: string | null) => {
      if (placeId === null) return null;
      const [p] = await drizzleDb.select({ id: stockLocations.id, code: stockLocations.code, name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.id, placeId)).limit(1);
      return p === undefined ? null : { id: p.id, label: `${p.code} · ${p.name}` };
    };
    return { ...s, place: await named(s.locationId), quarantine: await named(s.quarantineLocationId), bonded: await named(s.bondedLocationId), container: await categoryNamed(s.containerCategoryId), reasons: await c.rgns.reasons(ctx.companyId, { stopped: true }), rules: await c.rgns.rules(ctx.companyId) };
  });
}

export async function saveReceivingSettingsAction(input: unknown) {
  return await run('vendor_settings:manage', { surface: 'rgn/settings', action: 'save' }, async (ctx) => {
    const i = obj(input);
    const place = (v: unknown): string => {
      const t = str(v, 40);
      return t === '' ? '' : id(t);
    };
    await getContainer().rgns.saveSettings(ctx, { locationId: place(i.locationId), quarantineLocationId: place(i.quarantineLocationId), notifyVendor: i.notifyVendor !== false, photoForRefusals: i.photoForRefusals === true, temperatureLimitC: i.temperatureLimitC === null || i.temperatureLimitC === '' || i.temperatureLimitC === undefined ? null : Number(i.temperatureLimitC), bondedLocationId: place(i.bondedLocationId), containerCategoryId: str(i.containerCategoryId, 80), blindReceiving: i.blindReceiving === true, otherUnits: i.otherUnits !== false, minShelfLifeDays: Number(i.minShelfLifeDays ?? 0), overDeliveryAction: str(i.overDeliveryAction, 12), approvalValue: Number(i.approvalValue ?? 0), approverMustDiffer: i.approverMustDiffer !== false, allowNoOrder: i.allowNoOrder === true, noOrderMaxValue: Number(i.noOrderMaxValue ?? 0) });
  }, ['/admin/settings/inventory/receiving']);
}

export async function saveReceivingReasonAction(input: unknown) {
  return await run('vendor_settings:manage', { surface: 'rgn/settings', action: 'save_reason' }, async (ctx) => {
    const i = obj(input);
    await getContainer().rgns.saveReason(ctx.companyId, { code: str(i.code, 40), name: str(i.name, 80), disposition: str(i.disposition, 12) });
    return await getContainer().rgns.reasons(ctx.companyId, { stopped: true });
  }, ['/admin/settings/inventory/receiving']);
}

export async function setReceivingReasonActiveAction(code: string, active: boolean) {
  return await run('vendor_settings:manage', { surface: 'rgn/settings', action: active ? 'start_reason' : 'stop_reason' }, async (ctx) => {
    await getContainer().rgns.setReasonActive(ctx.companyId, str(code, 40), active);
    return await getContainer().rgns.reasons(ctx.companyId, { stopped: true });
  }, ['/admin/settings/inventory/receiving']);
}

export async function saveReceivingRuleAction(input: unknown) {
  return await run('vendor_settings:manage', { surface: 'rgn/settings', action: 'save_rule' }, async (ctx) => {
    const i = obj(input);
    const given = (v: unknown): string => {
      const t = str(v, 80);
      return t;
    };
    const vendor = given(i.vendorId);
    await getContainer().rgns.saveRule(ctx.companyId, { vendorId: vendor === '' ? '' : id(vendor), categoryId: given(i.categoryId), overPercent: str(i.overPercent, 8), minShelfLifeDays: str(i.minShelfLifeDays, 6) });
    return await getContainer().rgns.rules(ctx.companyId);
  }, ['/admin/settings/inventory/receiving']);
}

export async function deleteReceivingRuleAction(ruleId: string) {
  return await run('vendor_settings:manage', { surface: 'rgn/settings', action: 'delete_rule' }, async (ctx) => {
    await getContainer().rgns.deleteRule(ctx.companyId, id(ruleId));
    return await getContainer().rgns.rules(ctx.companyId);
  }, ['/admin/settings/inventory/receiving']);
}

/** Goods that arrived with no order: the order is made at the dock and a draft note is written against it. */
export async function receiveWithoutOrderAction(input: unknown) {
  return await run('rgn:no_order', { surface: 'rgn/no_order', action: 'create' }, async (ctx) => {
    const i = obj(input);
    const h = obj(i.header);
    const items = (Array.isArray(i.items) ? i.items.slice(0, 100) : []).map((x) => {
      const it = obj(x);
      return { productId: str(it.productId, 80), quantity: str(it.quantity, 20), unitPrice: str(it.unitPrice, 20) };
    });
    const header: RgnHeaderForm = { receivedDate: str(h.receivedDate, 12), deliveryNoteNo: str(h.deliveryNoteNo, 80), vehicle: str(h.vehicle, 80), notes: str(h.notes, 2000) };
    const c = getContainer();
    return await c.rgns.receiveWithoutOrder(ctx, c.purchaseOrders, { vendorId: id(i.vendorId), categoryId: str(i.categoryId, 80), header, items });
  }, ['/admin/vendors/receipts', '/admin/vendors/orders']);
}

/** How vendors' deliveries went in a period, a page at a time. */
export async function vendorPerformanceAction(input: unknown) {
  return await run('rgn:read', { surface: 'rgn/performance', action: 'view' }, async (ctx) => {
    const i = obj(input);
    const from = str(i.from, 10);
    const to = str(i.to, 10);
    const problem = periodProblem(from, to);
    if (problem !== null) throw new FinanceError('INVALID', problem);
    const cursor = typeof i.cursor === 'string' && i.cursor !== '' ? decodeCursor(i.cursor) : null;
    const page = await getContainer().rgns.performance(ctx.companyId, { from, to, after: cursor });
    return { rows: page.rows, nextCursor: page.next === null ? null : encodeCursor(page.next) };
  });
}

/** The excise stamp register, a page at a time. */
export async function stampRegisterAction(input: unknown) {
  return await run('rgn:read', { surface: 'rgn/stamps', action: 'view' }, async (ctx) => {
    const i = obj(input);
    const cursor = typeof i.cursor === 'string' && i.cursor !== '' ? decodeCursor(i.cursor) : null;
    const page = await getContainer().rgns.stampRegister(ctx.companyId, { query: str(i.query, 60).trim(), after: cursor });
    return { rows: page.rows, nextCursor: page.next === null ? null : encodeCursor(page.next), may: await canPermission('rgn:post') };
  });
}

export async function recordStampsAction(rangeId: string, used: number, destroyed: number, note: string) {
  return await run('rgn:post', { surface: 'rgn/stamps', action: 'record' }, async (ctx) => {
    await getContainer().rgns.recordStamps(ctx, id(rangeId), { used, destroyed, note: str(note, 300) });
  }, ['/admin/vendors/receipts/registers']);
}

/** Returnable containers held, by vendor and item. */
export async function containersAction() {
  return await run('rgn:read', { surface: 'rgn/containers', action: 'view' }, async (ctx) => await getContainer().rgns.containers(ctx.companyId));
}

export async function removeRgnFileAction(rgnId: string, attachmentId: string) {
  return await run('rgn:create', { surface: 'rgn/files', action: 'detach' }, async (ctx) => {
    await getContainer().rgns.detach(ctx, id(rgnId), id(attachmentId));
  }, ['/admin/vendors/receipts']);
}
