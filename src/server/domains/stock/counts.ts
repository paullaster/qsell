import { and, eq, inArray, sql } from 'drizzle-orm';
import { consumeStep, gateStep, requestStep } from '@/server/domains/controls/step-approval';
import { isRelaxed } from '@/server/domains/controls/controls';
import { underPath } from './bin-paths';
import { products, stockBins, stockDocumentLines, stockDocuments, stockLocations, stockLots, stockSettings, type StockDocumentLineRow, type StockDocumentRow, type StockLocationRow } from '@/server/db/drizzle/schema';
import { COUNT_MODES, MAX_DOCUMENT_LINES, checkBinCountEntries, checkCountEntries, countNeedsApproval, countVariance, varianceValue, type CountMode } from '@/lib/stock-documents';
import type { TrackingKind } from '@/lib/lots';
import { StockError } from './errors';
import { cleanReason, documentLines, journalChange, lockDocument, logStep, mustBe, nextNumber, productFacts, requireLedger, touch, unitProblem, type DocActor, type DocumentDeps, type Tx } from './documents';
import { refusalText } from '@/lib/separation';

const round = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/** On a two-person count still being counted, a person sees only their own figure for a line, never the other's. */
function unseen(doc: StockDocumentRow, line: StockDocumentLineRow, viewerId: string | undefined): StockDocumentLineRow {
  if (!doc.twoPerson || doc.state !== 'counting' || viewerId === undefined) return line;
  return {
    ...line,
    countedQuantity: line.countedBy === viewerId ? line.countedQuantity : null,
    secondQuantity: line.secondBy === viewerId ? line.secondQuantity : null,
  };
}
/** A whole-location count lists every product with stock there; more than this should be counted in parts (cycle counts). */
export const MAX_FULL_COUNT_LINES = 5000;

export interface CountInput {
  locationId: string;
  mode: unknown;
  blind?: boolean;
  /** The products to count in a cycle count. */
  productIds?: unknown;
  /** A count by bin: limit it to this container or bin. Empty means the whole location. */
  scopeBinId?: unknown;
  /** A count by bin of products of one sales speed (A, B or C) only. */
  velocityClass?: unknown;
  /** A second person counts the same lines blind and the two figures must agree. */
  twoPerson?: boolean;
  /** What made the count, such as a count schedule, so one is not opened while its last is still open. */
  source?: { type: string; id: string };
  note?: string;
}

export interface CountLineView {
  line: StockDocumentLineRow;
  productName: string;
  /** Hidden from the counter of a blind count until the count is handed in. */
  expected: number | null;
  /** Stock that moved after the snapshot, up to the moment the line was counted. */
  movedSince: number | null;
  variance: number | null;
}

export interface CountView {
  document: StockDocumentRow;
  lines: CountLineView[];
  varianceValue: number;
  needsApproval: boolean;
}

/**
 * Counting the stock at one location without stopping the shop. A count remembers where the ledger stood when it was opened; the
 * difference it posts is what was found less what should have been there at the moment of counting, so a sale made while counting is
 * not mistaken for a loss. A count whose differences are worth more than the company's limit needs a second person.
 * Design: docs/architecture/stock-locations.md §4.7.
 */
export class CountService {
  constructor(private readonly deps: DocumentDeps) {}

  private async threshold(tx: Tx, companyId: string): Promise<number> {
    const [s] = await tx.select({ v: stockSettings.countApprovalValue }).from(stockSettings).where(eq(stockSettings.companyId, companyId)).limit(1);
    return Number(s?.v ?? 0);
  }

  /** What the ledger said was at the location for a product when the count opened, for many products at once. */
  private async expectedAt(tx: Tx, locationId: string, snapshot: number, productIds: readonly string[]): Promise<Map<string, number>> {
    if (productIds.length === 0) return new Map();
    const rows = [...(await tx.execute<{ product_id: string; total: string }>(sql`
      SELECT product_id, COALESCE(sum(quantity), 0) AS total FROM stock_movements
      WHERE location_id = ${locationId}::uuid AND id <= ${snapshot} AND product_id IN (${sql.join(productIds.map((id) => sql`${id}`), sql`, `)})
      GROUP BY product_id`))];
    return new Map(rows.map((r) => [r.product_id, Number(r.total)]));
  }

  private async movedSince(tx: Tx, locationId: string, snapshot: number, productId: string, until: Date): Promise<number> {
    const rows = [...(await tx.execute<{ total: string }>(sql`
      SELECT COALESCE(sum(quantity), 0) AS total FROM stock_movements
      WHERE location_id = ${locationId}::uuid AND product_id = ${productId} AND id > ${snapshot} AND recorded_at <= ${until.toISOString()}::timestamptz`))];
    return Number(rows[0]?.total ?? 0);
  }

  async open(companyId: string, actor: DocActor, input: CountInput): Promise<{ id: string; number: string; lines: number }> {
    if (!(COUNT_MODES as readonly unknown[]).includes(input.mode)) throw new StockError('Choose a full count or a cycle count.', 'BAD_MODE');
    const mode = input.mode as CountMode;
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > 500) throw new StockError('Keep the note to 500 characters.', 'NOTE_TOO_LONG');
    return await this.deps.db.transaction(async (tx) => {
      await requireLedger(tx);
      const [loc] = await tx.select().from(stockLocations).where(and(eq(stockLocations.id, input.locationId), eq(stockLocations.companyId, companyId))).limit(1);
      if (loc === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
      if (!loc.isActive || loc.kind === 'transit') throw new StockError(`${loc.name} cannot be counted.`, 'INACTIVE');
      const snapshot = Number([...(await tx.execute<{ id: string }>(sql`SELECT COALESCE(max(id), 0) AS id FROM stock_movements`))][0]?.id ?? 0);
      if (mode === 'bin') {
        const made = await this.openBins(tx, companyId, actor, loc, input, note, snapshot);
        if (input.twoPerson === true || input.source !== undefined) {
          await tx.update(stockDocuments).set({ twoPerson: input.twoPerson === true, sourceType: input.source?.type ?? null, sourceId: input.source?.id ?? null }).where(eq(stockDocuments.id, made.id));
        }
        return made;
      }

      let productIds: string[];
      if (mode === 'full') {
        const rows = [...(await tx.execute<{ product_id: string }>(sql`
          SELECT m.product_id FROM stock_movements m JOIN products p ON p.id = m.product_id AND p.deleted_at IS NULL AND p.inventory_kind = 'inventory'
          WHERE m.location_id = ${loc.id}::uuid AND m.id <= ${snapshot} GROUP BY m.product_id HAVING sum(m.quantity) <> 0 ORDER BY m.product_id`))];
        productIds = rows.map((r) => r.product_id);
        if (productIds.length > MAX_FULL_COUNT_LINES) throw new StockError(`${loc.name} holds ${String(productIds.length)} products, more than one full count can list (${String(MAX_FULL_COUNT_LINES)}). Count it in parts, with cycle counts.`, 'TOO_MANY');
      } else {
        const ids: unknown = input.productIds;
        if (!Array.isArray(ids) || ids.length === 0 || !ids.every((x): x is string => typeof x === 'string' && x !== '')) throw new StockError('Choose the products to count.', 'NO_PRODUCTS');
        if (ids.length > MAX_DOCUMENT_LINES) throw new StockError(`A cycle count can list at most ${String(MAX_DOCUMENT_LINES)} products.`, 'TOO_MANY');
        productIds = [...new Set(ids)].sort();
        const facts = await productFacts(tx, productIds);
        if (productIds.some((id) => facts.get(id)?.deleted !== false)) throw new StockError('A product to count could not be found.', 'NO_PRODUCT');
        if (productIds.some((id) => facts.get(id)?.inventoryKind !== 'inventory')) throw new StockError('Cycle counts can include inventory-managed products only.', 'NOT_INVENTORY');
      }
      const id = crypto.randomUUID();
      const number = await nextNumber(this.deps, tx, 'stock_count', companyId, id);
      await tx.insert(stockDocuments).values({ id, companyId, number, kind: 'count', state: 'counting', fromLocationId: loc.id, countMode: mode, blind: input.blind === true, snapshotMovementId: snapshot, note, createdBy: actor.id });
      const expected = await this.expectedAt(tx, loc.id, snapshot, productIds);
      for (let i = 0; i < productIds.length; i += 500) {
        await tx.insert(stockDocumentLines).values(productIds.slice(i, i + 500).map((productId, j) => ({ documentId: id, lineNo: i + j + 1, productId, expectedQuantity: round(expected.get(productId) ?? 0) })));
      }
      await logStep(this.deps, tx, { id, companyId, kind: 'count' }, 'opened', actor, null, 'counting', { outcome: { number, location: loc.code, mode, blind: input.blind === true, lines: productIds.length, snapshot } });
      return { id, number, lines: productIds.length };
    });
  }

  /**
   * Opens a count of the bins of a location, or of one container: a line for each product in each bin, and each batch of it, as the
   * bin ledger stood at that moment. Bins blocked from counting are left out.
   */
  private async openBins(tx: Tx, companyId: string, actor: DocActor, loc: StockLocationRow, input: CountInput, note: string, snapshot: number): Promise<{ id: string; number: string; lines: number }> {
    if (loc.binMode === 'off') throw new StockError(`${loc.name} does not use bins. Count it by product, or switch bins on first.`, 'BINS_OFF');
    let scope = sql`true`;
    let scopeBinId: string | null = null;
    const speed = input.velocityClass === 'A' || input.velocityClass === 'B' || input.velocityClass === 'C' ? input.velocityClass : null;
    if (input.velocityClass !== undefined && input.velocityClass !== null && input.velocityClass !== '' && speed === null) throw new StockError('Sales speed is A, B or C.', 'BAD_CLASS');
    if (typeof input.scopeBinId === 'string' && input.scopeBinId !== '') {
      const [node] = await tx.select({ id: stockBins.id, path: stockBins.path }).from(stockBins).where(and(eq(stockBins.id, input.scopeBinId), eq(stockBins.locationId, loc.id), eq(stockBins.companyId, companyId))).limit(1);
      if (node === undefined) throw new StockError('That place to count could not be found in this location.', 'NOT_FOUND');
      scopeBinId = node.id;
      scope = underPath(sql.raw('b.path'), node.path);
    }
    const binSnapshot = Number([...(await tx.execute<{ id: string }>(sql`SELECT COALESCE(max(id), 0) AS id FROM stock_bin_movements`))][0]?.id ?? 0);
    const found = [
      ...(await tx.execute<{ product_id: string; bin_id: string; lot_code: string | null; lot_expires_on: string | null; q: string }>(sql`
        SELECT bm.product_id, bm.bin_id, l.code AS lot_code, l.expires_on::text AS lot_expires_on, sum(bm.quantity) AS q
        FROM stock_bin_movements bm
        JOIN stock_bins b ON b.id = bm.bin_id
        JOIN products p ON p.id = bm.product_id AND p.deleted_at IS NULL AND p.inventory_kind = 'inventory'
        LEFT JOIN stock_lots l ON l.id = bm.lot_id
        WHERE bm.location_id = ${loc.id}::uuid AND bm.id <= ${binSnapshot} AND NOT b.block_count AND ${scope}
          ${speed === null ? sql`` : sql`AND p.velocity_class = ${speed}`}
        GROUP BY bm.product_id, bm.bin_id, l.code, l.expires_on, b.pick_sequence, b.full_code
        HAVING sum(bm.quantity) <> 0
        ORDER BY b.pick_sequence NULLS LAST, b.full_code, bm.product_id, l.code
        LIMIT ${MAX_FULL_COUNT_LINES + 1}`)),
    ];
    if (found.length > MAX_FULL_COUNT_LINES) throw new StockError(`That is more than one count can list (${String(MAX_FULL_COUNT_LINES)} lines). Count a smaller part, an aisle at a time.`, 'TOO_MANY');
    const id = crypto.randomUUID();
    const number = await nextNumber(this.deps, tx, 'stock_count', companyId, id);
    await tx.insert(stockDocuments).values({ id, companyId, number, kind: 'count', state: 'counting', fromLocationId: loc.id, countMode: 'bin', blind: input.blind === true, snapshotMovementId: snapshot, snapshotBinMovementId: binSnapshot, scopeBinId, note, createdBy: actor.id });
    for (let i = 0; i < found.length; i += 500) {
      await tx.insert(stockDocumentLines).values(
        found.slice(i, i + 500).map((r, j) => ({ documentId: id, lineNo: i + j + 1, productId: r.product_id, binId: r.bin_id, lotCode: r.lot_code, lotExpiresOn: r.lot_expires_on, expectedQuantity: round(Number(r.q)) })),
      );
    }
    await logStep(this.deps, tx, { id, companyId, kind: 'count' }, 'opened', actor, null, 'counting', { outcome: { number, location: loc.code, mode: 'bin', blind: input.blind === true, lines: found.length, snapshot, binSnapshot, scope: scopeBinId } });
    return { id, number, lines: found.length };
  }

  /**
   * Writes down what was found in each bin: the product, the bin, the batch if there is one, and how many. Something not on the list
   * is added to it. The bin must be one of this location that may be counted.
   */
  async recordBins(companyId: string, actor: DocActor, id: string, entries: unknown): Promise<{ counted: number }> {
    const checked = checkBinCountEntries(entries);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_LINES');
    return await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counting'], 'counted into');
      if (doc.countMode !== 'bin') throw new StockError('This count is by product, not by bin.', 'NOT_BIN_COUNT');
      const lines = await documentLines(tx, id);
      const facts = await productFacts(tx, checked.entries.map((e) => e.productId));
      const binIds = [...new Set(checked.entries.map((e) => e.binId))];
      const bins = await tx.select({ id: stockBins.id, isLeaf: stockBins.isLeaf, isActive: stockBins.isActive, blockCount: stockBins.blockCount, code: stockBins.fullCode }).from(stockBins).where(and(inArray(stockBins.id, binIds), eq(stockBins.locationId, doc.fromLocationId ?? ''), eq(stockBins.companyId, companyId)));
      const key = (productId: string, binId: string | null, lot: string | null) => `${productId}|${binId ?? ''}|${(lot ?? '').toLowerCase()}`;
      const have = new Map(lines.map((l) => [key(l.productId, l.binId, l.lotCode), l]));
      if (lines.length + checked.entries.filter((e) => !have.has(key(e.productId, e.binId, e.lotCode))).length > MAX_FULL_COUNT_LINES) throw new StockError('This count is full.', 'TOO_MANY');
      let next = lines.reduce((m, l) => Math.max(m, l.lineNo), 0);
      for (const e of checked.entries) {
        const f = facts.get(e.productId);
        if (f === undefined || f.deleted) throw new StockError('A counted product could not be found.', 'NO_PRODUCT');
        const problem = unitProblem(f, e.quantity, 'The counted quantity');
        if (problem !== null) throw new StockError(problem, 'BAD_QUANTITY');
        const bin = bins.find((b) => b.id === e.binId);
        if (bin === undefined || !bin.isLeaf || !bin.isActive) throw new StockError('A bin to count could not be found in this location.', 'NO_BIN');
        if (bin.blockCount) throw new StockError(`${bin.code} is blocked from counting.`, 'BLOCKED');
        const existing = have.get(key(e.productId, e.binId, e.lotCode));
        if (existing === undefined) {
          next += 1;
          const expected = await this.binExpected(tx, doc, e.productId, e.binId, e.lotCode);
          await tx.insert(stockDocumentLines).values({ documentId: id, lineNo: next, productId: e.productId, binId: e.binId, lotCode: e.lotCode, lotExpiresOn: e.expiresOn, expectedQuantity: expected, countedQuantity: e.quantity, countedBy: actor.id, countedAt: sql`now()` });
        } else {
          if (doc.twoPerson && existing.secondBy === actor.id && !(await isRelaxed(tx, companyId, 'count_second_counter_same'))) throw new StockError('You counted this line as the second person. The first count has to be someone else.', 'SAME_PERSON');
          await tx.update(stockDocumentLines).set({ countedQuantity: e.quantity, countedBy: actor.id, countedAt: sql`now()` }).where(eq(stockDocumentLines.id, existing.id));
        }
      }
      await touch(tx, id, {});
      return { counted: checked.entries.length };
    });
  }

  /**
   * The second person's count of a count by bin that needs two. It is kept apart from the first and neither sees the other's figure
   * until the count is handed in. The second person cannot be the first. Where the two differ the count cannot be handed in until
   * one of them counts again.
   */
  async recordSecond(companyId: string, actor: DocActor, id: string, entries: unknown): Promise<{ counted: number }> {
    const checked = checkBinCountEntries(entries);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_LINES');
    return await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counting'], 'counted into');
      if (doc.countMode !== 'bin' || !doc.twoPerson) throw new StockError('This count does not need a second person.', 'NOT_TWO_PERSON');
      const lines = await documentLines(tx, id);
      const facts = await productFacts(tx, checked.entries.map((e) => e.productId));
      const key = (productId: string, binId: string | null, lot: string | null) => `${productId}|${binId ?? ''}|${(lot ?? '').toLowerCase()}`;
      const have = new Map(lines.map((l) => [key(l.productId, l.binId, l.lotCode), l]));
      let next = lines.reduce((m, l) => Math.max(m, l.lineNo), 0);
      for (const e of checked.entries) {
        const f = facts.get(e.productId);
        if (f === undefined || f.deleted) throw new StockError('A counted product could not be found.', 'NO_PRODUCT');
        const problem = unitProblem(f, e.quantity, 'The counted quantity');
        if (problem !== null) throw new StockError(problem, 'BAD_QUANTITY');
        const existing = have.get(key(e.productId, e.binId, e.lotCode));
        if (existing === undefined) {
          next += 1;
          const expected = await this.binExpected(tx, doc, e.productId, e.binId, e.lotCode);
          await tx.insert(stockDocumentLines).values({ documentId: id, lineNo: next, productId: e.productId, binId: e.binId, lotCode: e.lotCode, lotExpiresOn: e.expiresOn, expectedQuantity: expected, secondQuantity: e.quantity, secondBy: actor.id, secondAt: sql`now()` });
        } else {
          if (existing.countedBy === actor.id && !(await isRelaxed(tx, companyId, 'count_second_counter_same'))) throw new StockError('You counted this line first. The second count has to be someone else.', 'SAME_PERSON');
          await tx.update(stockDocumentLines).set({ secondQuantity: e.quantity, secondBy: actor.id, secondAt: sql`now()` }).where(eq(stockDocumentLines.id, existing.id));
        }
      }
      await touch(tx, id, {});
      return { counted: checked.entries.length };
    });
  }

  /** What the bin ledger said was in a bin for a product and batch when the count opened. */
  private async binExpected(tx: Tx, doc: StockDocumentRow, productId: string, binId: string, lotCode: string | null): Promise<number> {
    const rows = [
      ...(await tx.execute<{ q: string }>(sql`
        SELECT COALESCE(sum(bm.quantity), 0) AS q FROM stock_bin_movements bm LEFT JOIN stock_lots l ON l.id = bm.lot_id
        WHERE bm.location_id = ${doc.fromLocationId ?? ''}::uuid AND bm.product_id = ${productId} AND bm.bin_id = ${binId}::uuid
          AND bm.id <= ${doc.snapshotBinMovementId ?? 0} AND COALESCE(lower(l.code), '') = ${(lotCode ?? '').toLowerCase()}`)),
    ];
    return round(Number(rows[0]?.q ?? 0));
  }

  /** Writes down what was counted, each with who counted it and when. A product not on the list is added to it. */
  async record(companyId: string, actor: DocActor, id: string, entries: unknown): Promise<{ counted: number }> {
    const checked = checkCountEntries(entries);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_LINES');
    return await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counting'], 'counted into');
      if (doc.countMode === 'bin') throw new StockError('This count is by bin. Count each product in its bin.', 'IS_BIN_COUNT');
      const lines = await documentLines(tx, id);
      const facts = await productFacts(tx, checked.lines.map((l) => l.productId));
      const unlisted = checked.lines.filter((l) => !lines.some((x) => x.productId === l.productId));
      const expectedNew = await this.expectedAt(tx, doc.fromLocationId ?? '', doc.snapshotMovementId ?? 0, unlisted.map((l) => l.productId));
      let next = lines.reduce((m, l) => Math.max(m, l.lineNo), 0);
      if (lines.length + unlisted.length > MAX_FULL_COUNT_LINES) throw new StockError('This count is full.', 'TOO_MANY');
      for (const e of checked.lines) {
        const f = facts.get(e.productId);
        if (f === undefined || f.deleted) throw new StockError('A counted product could not be found.', 'NO_PRODUCT');
        const problem = unitProblem(f, e.quantity, 'The counted quantity');
        if (problem !== null) throw new StockError(problem, 'BAD_QUANTITY');
        const existing = lines.find((l) => l.productId === e.productId);
        if (existing === undefined) {
          next += 1;
          await tx.insert(stockDocumentLines).values({ documentId: id, lineNo: next, productId: e.productId, expectedQuantity: round(expectedNew.get(e.productId) ?? 0), countedQuantity: e.quantity, countedBy: actor.id, countedAt: sql`now()` });
        } else {
          await tx.update(stockDocumentLines).set({ countedQuantity: e.quantity, countedBy: actor.id, countedAt: sql`now()` }).where(eq(stockDocumentLines.id, existing.id));
        }
      }
      await touch(tx, id, {});
      return { counted: checked.lines.length };
    });
  }

  /** The counter hands the count in: no more figures, and the differences can now be seen. */
  async submit(companyId: string, actor: DocActor, id: string): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counting'], 'handed in');
      const lines = await documentLines(tx, id);
      if (!lines.some((l) => l.countedQuantity !== null)) throw new StockError('Count at least one product before handing the count in.', 'NOTHING_COUNTED');
      if (doc.twoPerson) {
        const touched = lines.filter((l) => l.countedQuantity !== null || l.secondQuantity !== null);
        const once = touched.filter((l) => l.countedQuantity === null || l.secondQuantity === null).length;
        const differ = touched.filter((l) => l.countedQuantity !== null && l.secondQuantity !== null && Math.round(l.countedQuantity * 1000) !== Math.round(l.secondQuantity * 1000)).length;
        if (once > 0 || differ > 0) {
          const parts = [once > 0 ? `${String(once)} line${once === 1 ? ' was' : 's were'} counted by one person only` : '', differ > 0 ? `${String(differ)} line${differ === 1 ? '' : 's'} where the two counts differ` : ''].filter((x) => x !== '');
          throw new StockError(`This count needs two people to agree: ${parts.join(' and ')}. Count those again.`, 'COUNTS_DIFFER');
        }
      }
      await touch(tx, id, { state: 'counted' });
      await logStep(this.deps, tx, doc, 'handed_in', actor, 'counting', 'counted', { outcome: { counted: lines.filter((l) => l.countedQuantity !== null).length } });
    });
    // Where a workflow covers the approval, the approvers have it in their queue from this moment.
    await requestStep(this.deps.db, { companyId, step: 'count.approve', documentId: id, actorId: actor.id });
  }

  /** The person who handed the count in takes it back to counting, until the first approver has approved. Inside the caller's transaction. */
  async recallIn(tx: Tx, companyId: string, actor: DocActor, id: string): Promise<void> {
    const doc = await lockDocument(tx, companyId, id, 'count');
    mustBe(doc, ['counted'], 'recalled');
    await touch(tx, id, { state: 'counting' });
    await logStep(this.deps, tx, doc, 'recalled', actor, 'counted', 'counting');
  }

  /** Back to counting, to correct figures, before it is posted. */
  async reopen(companyId: string, actor: DocActor, id: string): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counted'], 'reopened');
      await touch(tx, id, { state: 'counting' });
      await logStep(this.deps, tx, doc, 'reopened', actor, 'counted', 'counting');
    });
  }

  /** The same as `work` for a count by bin: what moved in each bin and batch after the snapshot, up to the moment it was counted. */
  private async workBins(tx: Tx, doc: StockDocumentRow, lines: StockDocumentLineRow[]) {
    const facts = await productFacts(tx, lines.map((l) => l.productId));
    const counted = lines.filter((l) => l.countedAt !== null);
    const until = counted.reduce((latest, l) => (l.countedAt !== null && l.countedAt > latest ? l.countedAt : latest), new Date(0));
    const moves =
      counted.length === 0
        ? []
        : [
            ...(await tx.execute<{ product_id: string; bin_id: string; lot: string; quantity: string; recorded_at: Date }>(sql`
              SELECT bm.product_id, bm.bin_id, COALESCE(lower(l.code), '') AS lot, bm.quantity, bm.recorded_at
              FROM stock_bin_movements bm LEFT JOIN stock_lots l ON l.id = bm.lot_id
              WHERE bm.location_id = ${doc.fromLocationId ?? ''}::uuid AND bm.id > ${doc.snapshotBinMovementId ?? 0} AND bm.recorded_at <= ${until.toISOString()}::timestamptz`)),
          ];
    return lines.map((l) => {
      const f = facts.get(l.productId);
      const base = { line: l, productName: f?.name ?? l.productId, cost: f?.cost ?? 0 };
      if (l.countedQuantity === null || l.countedAt === null) return { ...base, movedSince: null, variance: null };
      const at = l.countedAt;
      const lot = (l.lotCode ?? '').toLowerCase();
      const moved = moves.filter((m) => m.product_id === l.productId && m.bin_id === l.binId && m.lot === lot && new Date(m.recorded_at) <= at).reduce((n, m) => n + Number(m.quantity), 0);
      return { ...base, movedSince: round(moved), variance: countVariance(l.expectedQuantity ?? 0, moved, l.countedQuantity) };
    });
  }

  private async work(tx: Tx, doc: StockDocumentRow, lines: StockDocumentLineRow[]) {
    if (doc.countMode === 'bin') return await this.workBins(tx, doc, lines);
    const facts = await productFacts(tx, lines.map((l) => l.productId));
    const out: { line: StockDocumentLineRow; productName: string; cost: number; movedSince: number | null; variance: number | null }[] = [];
    for (const l of lines) {
      const f = facts.get(l.productId);
      if (l.countedQuantity === null || l.countedAt === null) {
        out.push({ line: l, productName: f?.name ?? l.productId, cost: f?.cost ?? 0, movedSince: null, variance: null });
        continue;
      }
      const moved = await this.movedSince(tx, doc.fromLocationId ?? '', doc.snapshotMovementId ?? 0, l.productId, l.countedAt);
      out.push({ line: l, productName: f?.name ?? l.productId, cost: f?.cost ?? 0, movedSince: round(moved), variance: countVariance(l.expectedQuantity ?? 0, moved, l.countedQuantity) });
    }
    return out;
  }

  /** The count with its differences. A blind count shows its counter no expected figures until it is handed in. */
  async get(companyId: string, id: string, options: { asCounter?: boolean; viewerId?: string } = {}): Promise<CountView> {
    return await this.deps.db.transaction(async (tx) => {
      const [doc] = await tx.select().from(stockDocuments).where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'count'))).limit(1);
      if (doc === undefined) throw new StockError('That count could not be found.', 'NOT_FOUND');
      const lines = await documentLines(tx, id);
      const limit = await this.threshold(tx, companyId);
      const worked = doc.state === 'posted' ? lines.map((l) => ({ line: l, productName: l.productId, cost: Number(l.unitCost), movedSince: null, variance: l.varianceQuantity })) : await this.work(tx, doc, lines);
      const names = await productFacts(tx, lines.map((l) => l.productId));
      const hide = doc.blind && doc.state === 'counting' && options.asCounter !== false;
      const value = varianceValue(worked.filter((w) => w.variance !== null).map((w) => ({ variance: w.variance ?? 0, unitCost: w.cost })));
      return {
        document: doc,
        lines: worked.map((w) => ({ line: unseen(doc, w.line, options.viewerId), productName: names.get(w.line.productId)?.name ?? w.productName, expected: hide ? null : w.line.expectedQuantity, movedSince: hide ? null : w.movedSince, variance: hide ? null : w.variance })),
        varianceValue: value,
        needsApproval: countNeedsApproval(value, limit),
      };
    });
  }

  /** A second person agrees to the differences. Whoever counted cannot be that person. */
  async approve(companyId: string, actor: DocActor, id: string): Promise<void> {
    const via = await gateStep(this.deps.db, { companyId, step: 'count.approve', documentId: id, actorId: actor.id }, (m) => new StockError(m, 'WAITING_APPROVAL'));
    await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counted'], 'approved');
      const lines = await documentLines(tx, id);
      if ((doc.createdBy === actor.id || lines.some((l) => l.countedBy === actor.id)) && via.state !== 'approved' && !(await isRelaxed(tx, companyId, 'count_approver_took_part'))) throw new StockError(refusalText('took part in this count', 'approve', 'stock'), 'SAME_PERSON');
      await consumeStep(tx, via, actor.id);
      await touch(tx, id, { state: 'approved', approvedBy: actor.id, approvedAt: sql`now()` });
      await logStep(this.deps, tx, doc, 'approved', actor, 'counted', 'approved');
    });
  }

  /** Makes the differences real: one count_variance movement per product that differs, and the matching journal line. */
  async post(companyId: string, actor: DocActor, id: string): Promise<{ adjusted: number }> {
    return await this.deps.db.transaction(async (tx) => {
      await requireLedger(tx);
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counted', 'approved'], 'posted');
      const lines = await documentLines(tx, id);
      const worked = await this.work(tx, doc, lines);
      const counted = worked.filter((w) => w.variance !== null);
      const value = varianceValue(counted.map((w) => ({ variance: w.variance ?? 0, unitCost: w.cost })));
      if (doc.state === 'counted' && countNeedsApproval(value, await this.threshold(tx, companyId))) {
        throw new StockError(`The differences are worth ${value.toFixed(2)}, more than can be posted without a second person agreeing.`, 'NEEDS_APPROVAL');
      }
      let adjusted = 0;
      const binLines = counted.filter((w) => w.line.binId !== null && (w.variance ?? 0) !== 0);
      const tracked = binLines.length === 0 ? [] : await tx.select({ id: products.id, tracking: products.tracking }).from(products).where(inArray(products.id, [...new Set(binLines.map((w) => w.line.productId))]));
      const named = binLines.length === 0 ? [] : await tx.select({ id: stockLots.id, productId: stockLots.productId, code: stockLots.code }).from(stockLots).where(inArray(stockLots.productId, [...new Set(binLines.map((w) => w.line.productId))]));
      const order = (x: { line: StockDocumentLineRow }, y: { line: StockDocumentLineRow }): number =>
        [x.line.productId.localeCompare(y.line.productId), (x.line.binId ?? '').localeCompare(y.line.binId ?? ''), (x.line.lotCode ?? '').localeCompare(y.line.lotCode ?? '')].find((c) => c !== 0) ?? 0;
      for (const w of [...counted].sort(order)) {
        const variance = w.variance ?? 0;
        if (variance !== 0) {
          // A line in a bin names the bin and the batch, so the stock is added to or taken from exactly where it was counted.
          let where: { bins?: { binId: string; lotId: string | null; quantity: number }[]; lot?: { code: string; expiresOn: string | null } } = {};
          if (w.line.binId !== null) {
            const followed: TrackingKind = tracked.find((t) => t.id === w.line.productId)?.tracking ?? 'none';
            const lotRow = w.line.lotCode === null ? undefined : named.find((n) => n.productId === w.line.productId && n.code.toLowerCase() === (w.line.lotCode ?? '').toLowerCase());
            if (variance > 0 && followed !== 'none' && w.line.lotCode === null) throw new StockError(`${w.productName} is followed by batch. Write the batch of what was found.`, 'LOT_NEEDED');
            if (variance < 0 && w.line.lotCode !== null && lotRow === undefined) throw new StockError(`Batch ${w.line.lotCode} of ${w.productName} could not be found.`, 'NO_LOT');
            where = {
              bins: [{ binId: w.line.binId, lotId: variance < 0 ? (lotRow?.id ?? null) : null, quantity: Math.abs(variance) }],
              ...(variance > 0 && followed !== 'none' && w.line.lotCode !== null ? { lot: { code: w.line.lotCode, expiresOn: w.line.lotExpiresOn } } : {}),
            };
          }
          await this.deps.ledger.post(tx, {
            ...where,
            companyId,
            productId: w.line.productId,
            locationId: doc.fromLocationId ?? '',
            type: 'count_variance',
            quantity: variance,
            unitCost: w.cost,
            documentType: 'stock_count',
            documentId: doc.id,
            documentLineId: `${w.line.id}:count`,
            reasonCode: 'stock_count',
            actor: { type: 'user', id: actor.id },
            note: `Count ${doc.number}: counted ${String(w.line.countedQuantity)}, expected ${String(round((w.line.expectedQuantity ?? 0) + (w.movedSince ?? 0)))}`,
          });
          await journalChange(tx, { productId: w.line.productId, delta: variance, changeType: 'physical_audit', referenceId: doc.number, actor: actor.id, note: `Count ${doc.number}` });
          adjusted += 1;
        }
        await tx.update(stockDocumentLines).set({ varianceQuantity: variance, unitCost: String(w.cost) }).where(eq(stockDocumentLines.id, w.line.id));
      }
      await touch(tx, id, { state: 'posted', postedBy: actor.id, postedAt: sql`now()` });
      await logStep(this.deps, tx, doc, 'posted', actor, doc.state, 'posted', { outcome: { counted: counted.length, adjusted, value } });
      return { adjusted };
    });
  }

  async cancel(companyId: string, actor: DocActor, id: string, reason: unknown): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'count');
      mustBe(doc, ['counting', 'counted', 'approved'], 'cancelled');
      const why = cleanReason(reason, 'the count is being cancelled');
      await touch(tx, id, { state: 'cancelled', cancelledBy: actor.id, cancelledAt: sql`now()`, cancelReason: why });
      await logStep(this.deps, tx, doc, 'cancelled', actor, doc.state, 'cancelled', { reason: why });
    });
  }
}
