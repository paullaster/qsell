'use server';

import { baseUnitCodes } from '@/server/domains/units/product-units';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { decisionLog, stockDocuments, stockLocations, stockSettings, unitsOfMeasure, users } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { canPermission } from '@/server/domains/access-control/guard';
import { FEW_TRANSFER_LINES, TRANSFER_STATES, isTransferState } from '@/lib/stock-documents';
import { decodeCursor, encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { PAGE_SIZE, searchText } from '@/server/domains/settings/paging';
import { idOf, objectOf, runStock } from './action-support';
import { StockError } from './errors';
import { TransferLinesService, type TransferSelector } from './transfer-lines-service';
import type { ImportRow } from '@/lib/line-import';

const ROOT = '/admin/inventory/transfers';

export interface TransferRowView {
  id: string;
  number: string;
  state: string;
  fromCode: string;
  toCode: string;
  lines: number;
  createdByName: string;
  createdAt: string;
  shippedAt: string | null;
}

export interface TransferLineView {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  shippedQuantity: number;
  receivedQuantity: number;
  writtenOffQuantity: number;
  returnedQuantity: number;
  inTransit: number;
  /** The unit of measure the quantities are in, for its own column. */
  unit: string;
  /** How the quantity was written when that was not in the product's own unit, like "2 case"; null otherwise. */
  entered: string | null;
}

export interface TransferStep {
  at: string;
  what: string;
  from: string | null;
  to: string | null;
  reason: string | null;
  by: string;
}

export interface TransferDetail {
  id: string;
  number: string;
  state: string;
  version: number;
  fromLocation: { id: string; code: string; name: string };
  toLocation: { id: string; code: string; name: string };
  note: string;
  createdAt: string;
  /** The products, when there are few enough to work through one by one; longer transfers are read a page at a time. */
  lines: TransferLineView[];
  lineCount: number;
  steps: TransferStep[];
  cancelReason: string | null;
  /** The company wants a second person to approve before a transfer is shipped. */
  approvalRequired: boolean;
  /** What the person looking may do, from their own permissions. */
  may: { request: boolean; approve: boolean; ship: boolean; receive: boolean };
}

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

/** User ids as names, for many at once. A person who has gone shows as their id. */
async function namesOf(ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => x !== null && /^[0-9a-f-]{36}$/i.test(x)))];
  if (wanted.length === 0) return new Map();
  const rows = await drizzleDb.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

const WORDS: Record<string, string> = {
  created: 'Created', changed: 'Changed', requested: 'Asked for', approved: 'Approved', shipped: 'Sent', received: 'Received', settled: 'Settled what did not arrive', cancelled: 'Cancelled',
};

/** Transfers, newest first, a page at a time, with a search on the number and a filter by state. */
export async function stockTransfersPageAction(input: unknown) {
  return await runStock('stock:read', async (ctx) => {
    const i = objectOf(input);
    const query = searchText({ query: typeof i.query === 'string' ? i.query : '' });
    const state = isTransferState(i.state) ? i.state : null;
    const after = typeof i.cursor === 'string' && i.cursor !== '' ? decodeCursor(i.cursor) : null;
    const conditions: (SQL | undefined)[] = [
      eq(stockDocuments.companyId, ctx.companyId),
      eq(stockDocuments.kind, 'transfer'),
      state === null ? undefined : eq(stockDocuments.state, state),
      query === '' ? undefined : sql`${stockDocuments.number} ILIKE ${`%${escapeLike(query)}%`}`,
      after === null ? undefined : sql`(${stockDocuments.createdAt}, ${stockDocuments.id}) < (${after.k}::timestamptz, ${after.id}::uuid)`,
    ];
    const rows = await drizzleDb
      .select({
        d: stockDocuments,
        key: sql<string>`to_char(${stockDocuments.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        lines: sql<number>`(SELECT count(*)::int FROM stock_document_lines l WHERE l.document_id = stock_documents.id)`,
        fromCode: sql<string>`(SELECT code FROM stock_locations WHERE id = ${stockDocuments.fromLocationId})`,
        toCode: sql<string>`(SELECT code FROM stock_locations WHERE id = ${stockDocuments.toLocationId})`,
      })
      .from(stockDocuments)
      .where(and(...conditions))
      .orderBy(desc(stockDocuments.createdAt), desc(stockDocuments.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    const names = await namesOf(page.map((r) => r.d.createdBy));
    const out: TransferRowView[] = page.map((r) => ({
      id: r.d.id,
      number: r.d.number,
      state: r.d.state,
      fromCode: r.fromCode,
      toCode: r.toCode,
      lines: r.lines,
      createdByName: names.get(r.d.createdBy) ?? r.d.createdBy,
      createdAt: r.d.createdAt.toISOString(),
      shippedAt: iso(r.d.shippedAt),
    }));
    const ledgerOn = (await getContainer().stockSettings.get()).ledgerMode;
    return { rows: out, nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor({ k: last.key, id: last.d.id }) : null, states: [...TRANSFER_STATES], ledgerOn };
  });
}

/** One transfer with its lines, its history and what this person may do to it. */
export async function stockTransferAction(id: unknown, options?: { allLines?: boolean }) {
  return await runStock('stock:read', async (ctx): Promise<TransferDetail> => {
    const view = await getContainer().stockTransfers.get(ctx.companyId, idOf(id, 'transfer'));
    const doc = view.document;
    const places = await drizzleDb.select({ id: stockLocations.id, code: stockLocations.code, name: stockLocations.name }).from(stockLocations).where(inArray(stockLocations.id, [doc.fromLocationId ?? '', doc.toLocationId ?? '']));
    const place = (pid: string | null) => places.find((p) => p.id === pid) ?? { id: pid ?? '', code: '?', name: 'Unknown location' };
    const log = await drizzleDb.select().from(decisionLog).where(and(eq(decisionLog.companyId, ctx.companyId), eq(decisionLog.subjectType, 'stock_transfer'), eq(decisionLog.subjectId, doc.id))).orderBy(decisionLog.occurredAt);
    const names = await namesOf([doc.createdBy, ...log.map((l) => l.actorId)]);
    const shown = options?.allLines === true || view.lines.length <= FEW_TRANSFER_LINES ? view.lines : [];
    const units = await baseUnitCodes(drizzleDb, shown.map((l) => l.productId));
    const enteredIn = [...new Set(shown.flatMap((l) => (l.enteredUnitId === null ? [] : [l.enteredUnitId])))];
    const writtenIn = new Map((enteredIn.length === 0 ? [] : await drizzleDb.select({ id: unitsOfMeasure.id, code: unitsOfMeasure.code }).from(unitsOfMeasure).where(inArray(unitsOfMeasure.id, enteredIn))).map((u) => [u.id, u.code]));
    const [settings] = await drizzleDb.select({ approval: stockSettings.transferRequiresApproval }).from(stockSettings).where(eq(stockSettings.companyId, ctx.companyId)).limit(1);
    const [request, approve, ship, receive] = await Promise.all([canPermission('stock:transfer_request'), canPermission('stock:transfer_approve'), canPermission('stock:transfer_ship'), canPermission('stock:transfer_receive')]);
    return {
      id: doc.id,
      number: doc.number,
      state: doc.state,
      version: doc.version,
      fromLocation: place(doc.fromLocationId),
      toLocation: place(doc.toLocationId),
      note: doc.note,
      createdAt: doc.createdAt.toISOString(),
      lineCount: view.lines.length,
      lines: shown.map((l) => ({ id: l.id, productId: l.productId, productName: l.productName, quantity: l.quantity, shippedQuantity: l.shippedQuantity, receivedQuantity: l.receivedQuantity, writtenOffQuantity: l.writtenOffQuantity, returnedQuantity: l.returnedQuantity, inTransit: l.inTransit, unit: units.get(l.productId) ?? '', entered: l.enteredUnitId === null || l.enteredQuantity === null ? null : `${String(l.enteredQuantity)} ${writtenIn.get(l.enteredUnitId) ?? ''}`.trim() })),
      steps: log.map((l) => ({ at: l.occurredAt.toISOString(), what: WORDS[l.action.replace('stock.transfer.', '')] ?? l.action, from: l.fromState, to: l.toState, reason: l.reasonText, by: names.get(l.actorId ?? '') ?? l.actorId ?? 'The system' })),
      cancelReason: doc.cancelReason,
      approvalRequired: settings?.approval === true,
      may: { request, approve, ship, receive },
    };
  });
}

const numbers = (raw: unknown): { productId: unknown; quantity: unknown }[] =>
  Array.isArray(raw) ? raw.map((l) => ({ productId: objectOf(l).productId, quantity: objectOf(l).quantity })) : [];

const inputOf = (raw: unknown) => {
  const i = objectOf(raw);
  return { fromLocationId: typeof i.fromLocationId === 'string' ? i.fromLocationId : '', toLocationId: typeof i.toLocationId === 'string' ? i.toLocationId : '', note: typeof i.note === 'string' ? i.note : '', lines: numbers(i.lines) };
};

export async function createStockTransferAction(input: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    const made = await getContainer().stockTransfers.create(ctx.companyId, { id: ctx.userId }, inputOf(input));
    return made;
  }, [ROOT]);
}

export async function updateStockTransferAction(id: unknown, expectedVersion: unknown, input: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) throw new StockError('Open the transfer again before saving.', 'CHANGED');
    await getContainer().stockTransfers.updateDraft(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), expectedVersion, inputOf(input));
    return { done: true };
  }, [ROOT]);
}

export async function requestStockTransferAction(id: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    await getContainer().stockTransfers.request(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'));
    return { done: true };
  }, [ROOT]);
}

export async function approveStockTransferAction(id: unknown) {
  return await runStock('stock:transfer_approve', async (ctx) => {
    await getContainer().stockTransfers.approve(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'));
    return { done: true };
  }, [ROOT]);
}

export async function cancelStockTransferAction(id: unknown, reason: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    await getContainer().stockTransfers.cancel(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), reason);
    return { done: true };
  }, [ROOT]);
}

const entriesOf = (raw: unknown): { lineId: string; quantity: number; action?: unknown }[] =>
  Array.isArray(raw)
    ? raw.map((e) => {
        const o = objectOf(e);
        return { lineId: idOf(o.lineId, 'line'), quantity: typeof o.quantity === 'number' ? o.quantity : Number.NaN, action: o.action };
      })
    : [];

export async function shipStockTransferAction(id: unknown, lines: unknown) {
  return await runStock('stock:transfer_ship', async (ctx) => {
    const given = lines === undefined || lines === null ? undefined : entriesOf(lines).map((e) => ({ lineId: e.lineId, quantity: e.quantity }));
    return await getContainer().stockTransfers.ship(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), given);
  }, [ROOT]);
}

export async function receiveStockTransferAction(id: unknown, lines: unknown) {
  return await runStock('stock:transfer_receive', async (ctx) => {
    const entries = lines === undefined || lines === null ? undefined : entriesOf(lines).map((e) => ({ lineId: e.lineId, quantity: e.quantity }));
    return await getContainer().stockTransfers.receive(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), entries);
  }, [ROOT]);
}

export async function resolveStockTransferAction(id: unknown, lines: unknown, reason: unknown) {
  return await runStock('stock:transfer_ship', async (ctx) => {
    const everything = objectOf(lines).all;
    const wholeTransfer: { all: 'write_off' | 'return_to_source' } | null = everything === 'write_off' || everything === 'return_to_source' ? { all: everything } : null;
    const entries = wholeTransfer ?? entriesOf(lines).map((e) => ({ lineId: e.lineId, quantity: e.quantity, action: e.action as 'write_off' | 'return_to_source' }));
    return await getContainer().stockTransfers.resolve(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), entries, reason);
  }, [ROOT]);
}

const lines = () => new TransferLinesService(drizzleDb);

const selectorOf = (raw: unknown): TransferSelector => {
  const o = objectOf(raw);
  if (Array.isArray(o.ids)) return { ids: o.ids.filter((x): x is string => typeof x === 'string') };
  if (typeof o.query === 'string') return { query: o.query };
  if (o.all === true) return { all: true };
  throw new StockError('Choose which lines.', 'INVALID');
};

/** Starts a draft with no products. The products are added afterwards, a page at a time. */
export async function startStockTransferAction(input: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockTransfers.start(ctx.companyId, { id: ctx.userId }, { fromLocationId: typeof i.fromLocationId === 'string' ? i.fromLocationId : '', toLocationId: typeof i.toLocationId === 'string' ? i.toLocationId : '', note: typeof i.note === 'string' ? i.note : '' });
  }, [ROOT]);
}

/** Changes the places and the note of a draft; its products stay. */
export async function changeStockTransferHeaderAction(id: unknown, expectedVersion: unknown, input: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) throw new StockError('Open the transfer again before saving.', 'CHANGED');
    const i = objectOf(input);
    await getContainer().stockTransfers.changeHeader(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), expectedVersion, { fromLocationId: typeof i.fromLocationId === 'string' ? i.fromLocationId : '', toLocationId: typeof i.toLocationId === 'string' ? i.toLocationId : '', note: typeof i.note === 'string' ? i.note : '' });
    return { done: true };
  }, [ROOT]);
}

/** A page of a transfer's products, with how each stands at both places. Read-only, for anyone who may see stock. */
export async function transferLinesAction(id: unknown, q: unknown) {
  return await runStock('stock:read', async (ctx) => {
    const o = objectOf(q);
    return await lines().page(ctx.companyId, idOf(id, 'transfer'), { query: typeof o.query === 'string' ? o.query : '', offset: typeof o.offset === 'number' ? o.offset : 0, limit: typeof o.limit === 'number' ? o.limit : 50 });
  });
}

/** The figures over the whole transfer: lines, units, and how many ask for more than is free. */
export async function transferSummaryAction(id: unknown) {
  return await runStock('stock:read', async (ctx) => await lines().summary(ctx.companyId, idOf(id, 'transfer')));
}

export async function saveTransferLinesAction(id: unknown, edited: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    const list = Array.isArray(edited) ? edited.map((e) => ({ id: typeof objectOf(e).id === 'string' ? String(objectOf(e).id) : '', quantity: typeof objectOf(e).quantity === 'string' ? String(objectOf(e).quantity) : '', unit: typeof objectOf(e).unit === 'string' ? String(objectOf(e).unit) : '' })) : [];
    return await lines().save(ctx.companyId, ctx.userId, idOf(id, 'transfer'), list);
  });
}

export async function addTransferItemsAction(id: unknown, items: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    const list = Array.isArray(items) ? items.map((e) => ({ productId: typeof objectOf(e).productId === 'string' ? String(objectOf(e).productId) : '', quantity: typeof objectOf(e).quantity === 'string' ? String(objectOf(e).quantity) : '', unit: typeof objectOf(e).unit === 'string' ? String(objectOf(e).unit) : '' })) : [];
    return await lines().addItems(ctx.companyId, ctx.userId, idOf(id, 'transfer'), list);
  });
}

export async function importTransferRowsAction(id: unknown, rows: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    const list: ImportRow[] = Array.isArray(rows)
      ? rows.map((r) => {
          const o = objectOf(r);
          return { row: typeof o.row === 'number' ? o.row : 0, code: typeof o.code === 'string' ? o.code : '', quantity: typeof o.quantity === 'string' ? o.quantity : '', price: '', unit: typeof o.unit === 'string' ? o.unit : '' };
        })
      : [];
    return await lines().importRows(ctx.companyId, ctx.userId, idOf(id, 'transfer'), list);
  });
}

export async function removeTransferLinesAction(id: unknown, selector: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => await lines().remove(ctx.companyId, ctx.userId, idOf(id, 'transfer'), selectorOf(selector)));
}

export async function changeTransferLinesAction(id: unknown, selector: unknown, patch: unknown) {
  return await runStock('stock:transfer_request', async (ctx) => {
    const o = objectOf(patch);
    return await lines().change(ctx.companyId, ctx.userId, idOf(id, 'transfer'), selectorOf(selector), { ...(typeof o.quantity === 'string' ? { quantity: o.quantity } : {}), ...(typeof o.unit === 'string' ? { unit: o.unit } : {}), ...(o.allFree === true ? { allFree: true } : {}) });
  });
}

/** The figures over the whole count of what arrived: products waiting, units on their way, units counted, and what is short. */
export async function arrivalSummaryAction(id: unknown) {
  return await runStock('stock:read', async (ctx) => await lines().arrivalSummary(ctx.companyId, idOf(id, 'transfer')));
}

export async function saveArrivalsAction(id: unknown, counted: unknown) {
  return await runStock('stock:transfer_receive', async (ctx) => {
    const list = Array.isArray(counted) ? counted.map((e) => ({ id: typeof objectOf(e).id === 'string' ? String(objectOf(e).id) : '', quantity: typeof objectOf(e).quantity === 'string' ? String(objectOf(e).quantity) : '' })) : [];
    return await lines().saveArrivals(ctx.companyId, ctx.userId, idOf(id, 'transfer'), list);
  });
}

export async function importArrivalsAction(id: unknown, rows: unknown) {
  return await runStock('stock:transfer_receive', async (ctx) => {
    const list: ImportRow[] = Array.isArray(rows)
      ? rows.map((r) => {
          const o = objectOf(r);
          return { row: typeof o.row === 'number' ? o.row : 0, code: typeof o.code === 'string' ? o.code : '', quantity: typeof o.quantity === 'string' ? o.quantity : '', price: '', unit: '' };
        })
      : [];
    return await lines().importArrivals(ctx.companyId, ctx.userId, idOf(id, 'transfer'), list);
  });
}

export async function changeArrivalsAction(id: unknown, selector: unknown, patch: unknown) {
  return await runStock('stock:transfer_receive', async (ctx) => {
    const o = objectOf(patch);
    const mode: 'all' | 'none' | 'set' = o.mode === 'none' || o.mode === 'set' ? o.mode : 'all';
    return await lines().changeArrivals(ctx.companyId, ctx.userId, idOf(id, 'transfer'), selectorOf(selector), { mode, ...(typeof o.quantity === 'string' ? { quantity: o.quantity } : {}) });
  });
}

/** Records the count of what arrived, and settles what is short as chosen: leave it on its way, write it off, or send it back. */
export async function receiveCountedAction(id: unknown, choice: unknown, reason: unknown) {
  return await runStock('stock:transfer_receive', async (ctx) => {
    const onShort = choice === 'write_off' || choice === 'return_to_source' ? choice : 'leave';
    if (onShort !== 'leave' && !(await canPermission('stock:transfer_ship'))) throw new StockError('You may record what arrived, but writing off or sending back what is short needs the permission to send transfers.', 'NOT_ALLOWED');
    return await getContainer().stockTransfers.receiveCounted(ctx.companyId, { id: ctx.userId }, idOf(id, 'transfer'), { onShort, reason });
  }, [ROOT]);
}
