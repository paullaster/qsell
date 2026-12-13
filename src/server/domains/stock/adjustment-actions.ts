'use server';

import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { decisionLog, itemBarcodes, productUnits, products, stockDocumentLines, stockDocuments, stockLocations, unitsOfMeasure, users } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { canPermission } from '@/server/domains/access-control/guard';
import { isAdjustmentState, type AdjustmentPolicy } from '@/lib/stock-adjustments';
import { normaliseCode } from '@/lib/barcodes';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { PAGE_SIZE, searchText } from '@/server/domains/settings/paging';
import { idOf, objectOf, runStock } from './action-support';
import type { AdjustLineResult, AdjustPreview, StoredReason } from './adjustments';

const ROOT = '/admin/inventory/adjustments';

export interface AdjustmentRowView {
  id: string;
  number: string;
  state: string;
  locationCode: string | null;
  lines: number;
  reasonName: string | null;
  createdByName: string;
  createdAt: string;
}

export interface AdjustmentStep {
  at: string;
  what: string;
  from: string | null;
  to: string | null;
  reason: string | null;
  by: string;
}

export interface AdjustmentDetail {
  id: string;
  number: string;
  state: string;
  version: number;
  note: string;
  reasonCode: string;
  location: { id: string; code: string; name: string } | null;
  createdByName: string;
  createdAt: string;
  lines: AdjustLineResult[];
  steps: AdjustmentStep[];
  verdict: AdjustPreview['verdict'];
  binMode: string;
  cancelReason: string | null;
  /** Whether the company works at locations (the new ledger) or only on the item's total. */
  byLocation: boolean;
  policy: Pick<AdjustmentPolicy, 'otherUnits' | 'allowSetMode' | 'gainCostRule'>;
  reasons: { code: string; name: string; direction: string; requiresNote: boolean }[];
  may: { adjust: boolean; approve: boolean; ownDocument: boolean };
}

const WORDS: Record<string, string> = { drafted: 'Started', requested: 'Handed in for approval', ready: 'Handed in', approved: 'Approved', sent_back: 'Sent back', posted: 'Posted', cancelled: 'Cancelled' };

async function namesOf(ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x)))];
  if (wanted.length === 0) return new Map();
  const rows = await drizzleDb.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

const reasonView = (r: StoredReason) => ({ code: r.code, name: r.name, direction: r.direction, requiresNote: r.requiresNote });

/** Adjustments, newest first, a page at a time, with a search on the number and filters by state and location. */
export async function stockAdjustmentsPageAction(input: unknown) {
  return await runStock('stock:read', async (ctx) => {
    const i = objectOf(input);
    const query = searchText({ query: typeof i.query === 'string' ? i.query : '' });
    const state = isAdjustmentState(i.state) ? i.state : null;
    const place = typeof i.locationId === 'string' && /^[0-9a-f-]{36}$/i.test(i.locationId) ? i.locationId : null;
    const after = typeof i.cursor === 'string' && i.cursor !== '' ? decodeCursor(i.cursor) : null;
    const conditions: (SQL | undefined)[] = [
      eq(stockDocuments.companyId, ctx.companyId),
      eq(stockDocuments.kind, 'adjustment'),
      state === null ? undefined : eq(stockDocuments.state, state),
      place === null ? undefined : eq(stockDocuments.fromLocationId, place),
      query === '' ? undefined : sql`${stockDocuments.number} ILIKE ${`%${escapeLike(query)}%`}`,
      after === null ? undefined : sql`(${stockDocuments.createdAt}, ${stockDocuments.id}) < (${after.k}::timestamptz, ${after.id}::uuid)`,
    ];
    const rows = await drizzleDb
      .select({
        d: stockDocuments,
        key: sql<string>`to_char(${stockDocuments.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        lines: sql<number>`(SELECT count(*)::int FROM stock_document_lines l WHERE l.document_id = stock_documents.id)`,
        locationCode: sql<string | null>`(SELECT code FROM stock_locations WHERE id = ${stockDocuments.fromLocationId})`,
        reasonName: sql<string | null>`(SELECT name FROM stock_adjustment_reasons r WHERE r.company_id = ${stockDocuments.companyId} AND r.code = ${stockDocuments.reasonCode})`,
      })
      .from(stockDocuments)
      .where(and(...conditions))
      .orderBy(desc(stockDocuments.createdAt), desc(stockDocuments.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    const names = await namesOf(page.map((r) => r.d.createdBy));
    const out: AdjustmentRowView[] = page.map((r) => ({ id: r.d.id, number: r.d.number, state: r.d.state, locationCode: r.locationCode, lines: r.lines, reasonName: r.reasonName, createdByName: names.get(r.d.createdBy) ?? r.d.createdBy, createdAt: r.d.createdAt.toISOString() }));
    return { rows: out, nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor({ k: last.key, id: last.d.id }) : null };
  });
}

/** One adjustment with its lines as they would post now (or as they posted), its history and what this person may do to it. */
export async function stockAdjustmentAction(id: unknown) {
  return await runStock('stock:read', async (ctx): Promise<AdjustmentDetail> => {
    const [adjust, approve] = await Promise.all([canPermission('stock:adjust'), canPermission('stock:adjust_approve')]);
    const view = await getContainer().stockAdjustments.get(ctx.companyId, idOf(id, 'adjustment'));
    const doc = view.document;
    const [place] = doc.fromLocationId === null ? [undefined] : await drizzleDb.select({ id: stockLocations.id, code: stockLocations.code, name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.id, doc.fromLocationId));
    const log = await drizzleDb.select().from(decisionLog).where(and(eq(decisionLog.companyId, ctx.companyId), eq(decisionLog.subjectType, 'stock_adjustment'), eq(decisionLog.subjectId, doc.id))).orderBy(decisionLog.occurredAt);
    const names = await namesOf([doc.createdBy, ...log.map((l) => l.actorId)]);
    return {
      id: doc.id,
      number: doc.number,
      state: doc.state,
      version: doc.version,
      note: doc.note,
      reasonCode: doc.reasonCode ?? '',
      location: place ?? null,
      createdByName: names.get(doc.createdBy) ?? doc.createdBy,
      createdAt: doc.createdAt.toISOString(),
      lines: view.preview.lines,
      steps: log.map((l) => ({ at: l.occurredAt.toISOString(), what: WORDS[l.action.replace('stock.adjustment.', '')] ?? l.action, from: l.fromState, to: l.toState, reason: l.reasonText, by: names.get(l.actorId ?? '') ?? (l.actorId ?? '') })),
      verdict: view.preview.verdict,
      binMode: view.preview.binMode,
      cancelReason: doc.cancelReason,
      byLocation: view.ledgerOn,
      policy: { otherUnits: view.policy.otherUnits, allowSetMode: view.policy.allowSetMode, gainCostRule: view.policy.gainCostRule },
      reasons: view.reasons.filter((r) => r.isActive).map(reasonView),
      may: { adjust, approve, ownDocument: doc.createdBy === ctx.userId },
    };
  });
}

export interface AdjustmentFormView {
  byLocation: boolean;
  defaultLocation: { id: string; label: string } | null;
  policy: Pick<AdjustmentPolicy, 'otherUnits' | 'allowSetMode' | 'gainCostRule' | 'requireNote'>;
  reasons: { code: string; name: string; direction: string; requiresNote: boolean }[];
}

/** What the new-adjustment form needs: whether stock is kept by location, the company's rules, and the reasons to choose from. */
export async function stockAdjustmentFormAction() {
  return await runStock('stock:adjust', async (ctx): Promise<AdjustmentFormView> => {
    const c = getContainer();
    const [policy, reasons, ledgerOn] = await Promise.all([c.stockAdjustments.policy(ctx.companyId), c.stockAdjustments.reasons(ctx.companyId), c.stockSettings.get().then((s) => s.ledgerMode)]);
    const [place] = ledgerOn ? await drizzleDb.select({ id: stockLocations.id, code: stockLocations.code, name: stockLocations.name }).from(stockLocations).where(and(eq(stockLocations.companyId, ctx.companyId), eq(stockLocations.isDefault, true), eq(stockLocations.isActive, true))).limit(1) : [];
    return {
      byLocation: ledgerOn,
      defaultLocation: place === undefined ? null : { id: place.id, label: `${place.code} · ${place.name}` },
      policy: { otherUnits: policy.otherUnits, allowSetMode: policy.allowSetMode, gainCostRule: policy.gainCostRule, requireNote: policy.requireNote },
      reasons: reasons.map(reasonView),
    };
  });
}

export interface AdjustmentItemView {
  id: string;
  name: string;
  sku: string;
  baseUnit: { id: string; name: string; decimals: number };
  units: { id: string; name: string; size: number; decimals: number }[];
  tracking: 'none' | 'lot' | 'lot_expiry';
  /** The unit a scanned code stood for, when it was not the base unit. */
  scannedUnitId: string | null;
}

async function itemFacts(productId: string, scannedUnitId: string | null): Promise<AdjustmentItemView | null> {
  const [p] = await drizzleDb
    .select({ id: products.id, name: products.name, sku: products.sku, tracking: products.tracking, kind: products.inventoryKind, baseUnitId: products.baseUnitId, unitName: unitsOfMeasure.name, decimals: unitsOfMeasure.decimals })
    .from(products)
    .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
    .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
    .limit(1);
  if (p?.kind !== 'inventory') return null;
  const others = await drizzleDb
    .select({ id: productUnits.unitId, size: productUnits.qtyPerBase, name: unitsOfMeasure.name, decimals: unitsOfMeasure.decimals })
    .from(productUnits)
    .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
    .where(eq(productUnits.productId, productId));
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    baseUnit: { id: p.baseUnitId, name: p.unitName ?? 'unit', decimals: p.decimals ?? 3 },
    units: others.filter((o) => Number(o.size) !== 1).map((o) => ({ id: o.id, name: o.name, size: Number(o.size), decimals: o.decimals })).sort((a, b) => a.size - b.size),
    tracking: p.tracking,
    scannedUnitId: scannedUnitId !== null && others.some((o) => o.id === scannedUnitId && Number(o.size) !== 1) ? scannedUnitId : null,
  };
}

/** What a chosen item is counted in: its unit, the other units it is kept in, and whether it is followed by batch. */
export async function adjustmentItemAction(productId: unknown) {
  return await runStock('stock:adjust', async () => {
    const found = await itemFacts(typeof productId === 'string' ? productId.slice(0, 80) : '', null);
    if (found === null) return null;
    return found;
  });
}

/** An item by a typed or scanned code: a barcode (and the unit it stands for), a SKU or a stock code. Null when nothing has it. */
export async function adjustmentItemByCodeAction(code: unknown) {
  return await runStock('stock:adjust', async (ctx) => {
    const typed = typeof code === 'string' ? code.trim().slice(0, 80) : '';
    if (typed === '') return null;
    const [bar] = await drizzleDb.select({ productId: itemBarcodes.productId, unitId: itemBarcodes.unitId }).from(itemBarcodes).where(and(eq(itemBarcodes.companyId, ctx.companyId), eq(itemBarcodes.code, normaliseCode(typed)))).limit(1);
    if (bar !== undefined) return await itemFacts(bar.productId, bar.unitId);
    const [p] = await drizzleDb.select({ id: products.id }).from(products).where(and(sql`${products.deletedAt} IS NULL`, sql`(lower(${products.sku}) = ${typed.toLowerCase()} OR lower(${products.stockCode}) = ${typed.toLowerCase()})`)).limit(1);
    return p === undefined ? null : await itemFacts(p.id, null);
  });
}

/** The lines of pasted text, matched to items by code. Rows that match nothing are said, not dropped silently. */
export async function adjustmentPasteAction(raw: unknown) {
  return await runStock('stock:adjust', async (ctx) => {
    const { parsePasted } = await import('@/lib/stock-adjustments');
    const parsed = parsePasted(typeof raw === 'string' ? raw.slice(0, 60_000) : '');
    const reasons = await getContainer().stockAdjustments.reasons(ctx.companyId);
    const lines: { productId: string; name: string; mode: string; quantity: number; unitId: string | null; reasonCode: string }[] = [];
    const problems = [...parsed.problems];
    for (const row of parsed.rows.slice(0, 500)) {
      const code = normaliseCode(row.code);
      const [bar] = await drizzleDb.select({ productId: itemBarcodes.productId, unitId: itemBarcodes.unitId }).from(itemBarcodes).where(and(eq(itemBarcodes.companyId, ctx.companyId), eq(itemBarcodes.code, code))).limit(1);
      const [p] = bar !== undefined ? await drizzleDb.select({ id: products.id, name: products.name, baseUnitId: products.baseUnitId }).from(products).where(eq(products.id, bar.productId)).limit(1) : await drizzleDb.select({ id: products.id, name: products.name, baseUnitId: products.baseUnitId }).from(products).where(and(sql`${products.deletedAt} IS NULL`, eq(products.inventoryKind, 'inventory'), sql`(lower(${products.sku}) = ${row.code.toLowerCase()} OR lower(${products.stockCode}) = ${row.code.toLowerCase()})`)).limit(1);
      if (p === undefined) {
        problems.push(`Row ${String(row.line)}: nothing has the code ${row.code}.`);
        continue;
      }
      const reason = row.reasonCode === '' ? null : reasons.find((r) => r.code === row.reasonCode);
      if (row.reasonCode !== '' && reason === undefined) problems.push(`Row ${String(row.line)}: ${row.reasonCode} is not one of the reasons.`);
      lines.push({ productId: p.id, name: p.name, mode: row.mode, quantity: row.quantity, unitId: bar?.unitId != null && bar.unitId !== p.baseUnitId ? bar.unitId : null, reasonCode: reason?.code ?? '' });
    }
    return { lines, problems };
  });
}

export async function previewStockAdjustmentAction(input: unknown) {
  return await runStock('stock:adjust', async (ctx) => await getContainer().stockAdjustments.preview(ctx.companyId, input));
}

export async function saveStockAdjustmentAction(input: unknown) {
  return await runStock('stock:adjust', async (ctx) => await getContainer().stockAdjustments.save(ctx.companyId, { id: ctx.userId }, input), [ROOT]);
}

export async function submitStockAdjustmentAction(id: unknown) {
  return await runStock('stock:adjust', async (ctx) => await getContainer().stockAdjustments.submit(ctx.companyId, { id: ctx.userId }, idOf(id, 'adjustment')), [ROOT, '/admin/inventory']);
}

export async function approveStockAdjustmentAction(id: unknown) {
  return await runStock('stock:adjust_approve', async (ctx) => await getContainer().stockAdjustments.approve(ctx.companyId, { id: ctx.userId }, idOf(id, 'adjustment')), [ROOT, '/admin/inventory']);
}

export async function rejectStockAdjustmentAction(id: unknown, reason: unknown) {
  return await runStock('stock:adjust_approve', async (ctx) => {
    await getContainer().stockAdjustments.reject(ctx.companyId, { id: ctx.userId }, idOf(id, 'adjustment'), reason);
    return { done: true };
  }, [ROOT]);
}

export async function postStockAdjustmentAction(id: unknown) {
  return await runStock('stock:adjust', async (ctx) => await getContainer().stockAdjustments.post(ctx.companyId, { id: ctx.userId }, idOf(id, 'adjustment')), [ROOT, '/admin/inventory']);
}

export async function cancelStockAdjustmentAction(id: unknown, reason: unknown) {
  return await runStock('stock:adjust', async (ctx) => {
    await getContainer().stockAdjustments.cancel(ctx.companyId, { id: ctx.userId }, idOf(id, 'adjustment'), reason);
    return { done: true };
  }, [ROOT]);
}

export interface AdjustmentSettingsView {
  policy: AdjustmentPolicy;
  reasons: (StoredReason & { used: number })[];
}

/** The company's rules and the whole list of reasons, stopped ones too, with how often each has been used. */
export async function stockAdjustmentSettingsAction() {
  return await runStock('stock:adjust_manage', async (ctx): Promise<AdjustmentSettingsView> => {
    const c = getContainer();
    const [policy, reasons] = await Promise.all([c.stockAdjustments.policy(ctx.companyId), c.stockAdjustments.reasons(ctx.companyId, { stopped: true })]);
    const counts = await drizzleDb
      .select({ code: stockDocumentLines.reasonCode, n: sql<number>`count(*)::int` })
      .from(stockDocumentLines)
      .innerJoin(stockDocuments, eq(stockDocuments.id, stockDocumentLines.documentId))
      .where(and(eq(stockDocuments.companyId, ctx.companyId), eq(stockDocuments.kind, 'adjustment')))
      .groupBy(stockDocumentLines.reasonCode);
    const used = new Map(counts.map((r) => [r.code ?? '', r.n]));
    const { updatedAt: _unused, ...rules } = policy;
    return { policy: rules, reasons: reasons.map((r) => ({ ...r, used: used.get(r.code) ?? 0 })) };
  });
}

export async function saveAdjustmentPolicyAction(raw: unknown) {
  return await runStock('stock:adjust_manage', async (ctx) => await getContainer().stockAdjustments.savePolicy(ctx.companyId, { id: ctx.userId }, raw), ['/admin/settings/inventory/adjustments']);
}

export async function saveAdjustmentReasonAction(raw: unknown) {
  return await runStock('stock:adjust_manage', async (ctx) => await getContainer().stockAdjustments.saveReason(ctx.companyId, raw), ['/admin/settings/inventory/adjustments']);
}

export async function setAdjustmentReasonActiveAction(code: unknown, active: unknown) {
  return await runStock('stock:adjust_manage', async (ctx) => {
    await getContainer().stockAdjustments.setReasonActive(ctx.companyId, code, active);
    return { done: true };
  }, ['/admin/settings/inventory/adjustments']);
}
