import { and, asc, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { products, stockBinBalances, stockBins, stockHandlingUnitLines, stockHandlingUnits, stockLocations, stockLots, unitsOfMeasure } from '@/server/db/drizzle/schema';
import { HANDLING_KIND_WORDS, isHandlingKind, roomOnPallets, unitCodeOf, unitNoteOk, type HandlingKind } from '@/lib/handling-units';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import { BinLedger } from './bin-ledger';
import { StockError } from './errors';
import { unitDisagreements } from './handling-unit-lines';
import type { Queryable } from './ledger';

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
const PAGE = 50;

export interface UnitLineView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  lotId: string | null;
  lotCode: string | null;
  expiresOn: string | null;
  quantity: number;
}

export interface UnitView {
  id: string;
  code: string;
  kind: HandlingKind;
  kindWords: string;
  state: 'active' | 'dissolved';
  locationId: string;
  locationCode: string;
  locationName: string;
  binId: string | null;
  binCode: string | null;
  note: string;
  version: number;
  createdAt: string;
  lines: UnitLineView[];
}

export interface UnitRow {
  id: string;
  code: string;
  kind: HandlingKind;
  kindWords: string;
  state: 'active' | 'dissolved';
  locationCode: string;
  binCode: string | null;
  lines: number;
  note: string;
  createdAt: string;
}

/**
 * Pallets, cases and cages. A handling unit sits in one bin and names how much of which products and batches in that bin travel with
 * it. The stock stays the bin's, so every figure the books and the ledgers read is untouched; moving a unit moves each of its lines
 * between bins in one transaction (all of it, or none), and stock that leaves a bin any other way is taken off the units in it.
 * Design: docs/architecture/bins-and-putaway.md, B-8.
 */
export class HandlingUnitService {
  private readonly ledger = new BinLedger();

  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
  ) {}

  private async binOf(tx: Queryable, companyId: string, locationId: string, binId: string) {
    const [bin] = await tx
      .select({ id: stockBins.id, code: stockBins.fullCode, active: stockBins.isActive, leaf: stockBins.isLeaf, blockInbound: stockBins.blockInbound })
      .from(stockBins)
      .where(and(eq(stockBins.id, binId), eq(stockBins.companyId, companyId), eq(stockBins.locationId, locationId)))
      .limit(1);
    if (bin === undefined || !bin.active || !bin.leaf) throw new StockError('That bin could not be found in this location, or it is retired.', 'NOT_FOUND');
    return bin;
  }

  async create(companyId: string, actor: string, input: { locationId: string; kind: unknown; binId: string; note?: string }): Promise<{ id: string; code: string }> {
    if (!isHandlingKind(input.kind)) throw new StockError('Choose pallet, case or cage.', 'BAD_INPUT');
    const note = (input.note ?? '').trim();
    if (!unitNoteOk(note)) throw new StockError('The note can be at most 200 characters.', 'BAD_INPUT');
    return await this.db.transaction(async (tx) => {
      const [loc] = await tx.select({ id: stockLocations.id, mode: stockLocations.binMode }).from(stockLocations).where(and(eq(stockLocations.id, input.locationId), eq(stockLocations.companyId, companyId))).limit(1);
      if (loc === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
      if (loc.mode === 'off') throw new StockError('This location is not using bins yet. Switch bins on first.', 'BINS_OFF');
      await this.binOf(tx, companyId, loc.id, input.binId);
      const id = crypto.randomUUID();
      const { number } = await this.numbering.assign('stock_handling_unit', { companyId, date: businessDate(), document: { kind: 'stock_handling_unit', id } }, tx);
      await tx.insert(stockHandlingUnits).values({ id, companyId, locationId: loc.id, code: number, kind: input.kind as HandlingKind, binId: input.binId, note, createdBy: actor });
      return { id, code: number };
    });
  }

  private async lockActive(tx: Queryable, companyId: string, unitId: string) {
    const [unit] = await tx.select().from(stockHandlingUnits).where(and(eq(stockHandlingUnits.id, unitId), eq(stockHandlingUnits.companyId, companyId))).limit(1).for('update');
    if (unit === undefined) throw new StockError('That pallet could not be found.', 'NOT_FOUND');
    if (unit.state !== 'active' || unit.binId === null) throw new StockError(`${unit.code} has been taken apart.`, 'DISSOLVED');
    return { ...unit, binId: unit.binId };
  }

  /** Puts an amount of a product (and batch) that is in the unit's bin onto the unit. */
  async pack(companyId: string, unitId: string, input: { productId: string; lotId?: string | null; quantity: number }): Promise<void> {
    const q = milli(input.quantity);
    if (!Number.isFinite(input.quantity) || q <= 0 || Math.abs(input.quantity * SCALE - q) > 1e-6) throw new StockError('Enter a quantity above zero, to at most three decimals.', 'BAD_QUANTITY');
    await this.db.transaction(async (tx) => {
      const unit = await this.lockActive(tx, companyId, unitId);
      const [p] = await tx.select({ id: products.id, tracking: products.tracking, name: products.name }).from(products).where(eq(products.id, input.productId)).limit(1);
      if (p === undefined) throw new StockError('That product could not be found.', 'NOT_FOUND');
      const rows = await tx
        .select({ lotId: stockBinBalances.lotId, onHand: sql<number>`${stockBinBalances.onHand}::float8` })
        .from(stockBinBalances)
        .where(and(eq(stockBinBalances.binId, unit.binId), eq(stockBinBalances.productId, p.id), sql`${stockBinBalances.onHand} > 0`));
      if (rows.length === 0) throw new StockError(`There is none of ${p.name} in ${await this.codeOfBin(tx, unit.binId)}.`, 'NOT_IN_BIN');
      let lotId: string | null = input.lotId ?? null;
      if (lotId === null && rows.length > 1) throw new StockError('That bin holds more than one batch of this product. Choose the batch.', 'LOT_NEEDED');
      lotId ??= rows[0]?.lotId ?? null;
      const held = rows.find((r) => (r.lotId ?? null) === lotId);
      if (held === undefined) throw new StockError('The bin holds none of that batch.', 'NOT_IN_BIN');
      const lotIs = lotId === null ? sql`${stockHandlingUnitLines.lotId} IS NULL` : eq(stockHandlingUnitLines.lotId, lotId);
      const [claimed] = await tx
        .select({ q: sql<number>`coalesce(sum(${stockHandlingUnitLines.quantity}), 0)::float8` })
        .from(stockHandlingUnitLines)
        .innerJoin(stockHandlingUnits, eq(stockHandlingUnits.id, stockHandlingUnitLines.unitId))
        .where(and(eq(stockHandlingUnits.binId, unit.binId), eq(stockHandlingUnits.state, 'active'), eq(stockHandlingUnitLines.productId, p.id), lotIs));
      const fit = roomOnPallets(held.onHand, claimed?.q ?? 0, input.quantity);
      if (!fit.ok) throw new StockError(fit.error, 'NO_ROOM');
      await tx.execute(sql`
        INSERT INTO stock_handling_unit_lines (unit_id, product_id, lot_id, quantity)
        VALUES (${unitId}::uuid, ${p.id}, ${lotId}::uuid, ${input.quantity})
        ON CONFLICT (unit_id, product_id, (coalesce(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)))
        DO UPDATE SET quantity = stock_handling_unit_lines.quantity + EXCLUDED.quantity`);
      await tx.update(stockHandlingUnits).set({ version: sql`${stockHandlingUnits.version} + 1` }).where(eq(stockHandlingUnits.id, unitId));
    });
  }

  private async codeOfBin(tx: Queryable, binId: string): Promise<string> {
    const [b] = await tx.select({ code: stockBins.fullCode }).from(stockBins).where(eq(stockBins.id, binId)).limit(1);
    return b?.code ?? 'the bin';
  }

  /** Takes a line (or part of it) off the unit. The stock stays in the bin, loose. */
  async unpack(companyId: string, unitId: string, lineId: string, quantity: number | null): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockActive(tx, companyId, unitId);
      const [line] = await tx.select({ id: stockHandlingUnitLines.id, q: sql<number>`${stockHandlingUnitLines.quantity}::float8` }).from(stockHandlingUnitLines).where(and(eq(stockHandlingUnitLines.id, lineId), eq(stockHandlingUnitLines.unitId, unitId))).limit(1).for('update');
      if (line === undefined) throw new StockError('That line is not on this pallet.', 'NOT_FOUND');
      if (quantity !== null && (!Number.isFinite(quantity) || milli(quantity) <= 0 || Math.abs(quantity * SCALE - milli(quantity)) > 1e-6)) throw new StockError('Enter a quantity above zero, to at most three decimals.', 'BAD_QUANTITY');
      if (quantity === null || milli(quantity) >= milli(line.q)) await tx.delete(stockHandlingUnitLines).where(eq(stockHandlingUnitLines.id, lineId));
      else await tx.update(stockHandlingUnitLines).set({ quantity: (milli(line.q) - milli(quantity)) / SCALE }).where(eq(stockHandlingUnitLines.id, lineId));
      await tx.update(stockHandlingUnits).set({ version: sql`${stockHandlingUnits.version} + 1` }).where(eq(stockHandlingUnits.id, unitId));
    });
  }

  /** Moves the whole unit to another bin of its location: every line goes, or none does. */
  async move(companyId: string, actor: string, unitId: string, toBinId: string, version?: number): Promise<{ code: string; from: string; to: string; lines: number }> {
    return await this.db.transaction(async (tx) => {
      const unit = await this.lockActive(tx, companyId, unitId);
      if (version !== undefined && unit.version !== version) throw new StockError('Someone else changed this pallet. Reload to see their change.', 'STALE');
      if (unit.binId === toBinId) throw new StockError(`${unit.code} is already in that bin.`, 'BAD_BINS');
      const to = await this.binOf(tx, companyId, unit.locationId, toBinId);
      const from = await this.binOf(tx, companyId, unit.locationId, unit.binId);
      const lines = await tx.select().from(stockHandlingUnitLines).where(eq(stockHandlingUnitLines.unitId, unitId)).orderBy(asc(stockHandlingUnitLines.createdAt), asc(stockHandlingUnitLines.id));
      // The unit's own claim is let go first, so cutting back what is left in the old bin only ever concerns other pallets.
      await tx.delete(stockHandlingUnitLines).where(eq(stockHandlingUnitLines.unitId, unitId));
      for (const l of lines) {
        try {
          await this.ledger.move(tx, { companyId, locationId: unit.locationId, productId: l.productId, fromBinId: unit.binId, toBinId, quantity: l.quantity, lotId: l.lotId, actor: { type: 'user', id: actor }, reasonCode: 'pallet_move', note: `${unit.code} moved to ${to.code}` });
        } catch (error) {
          if (error instanceof StockError) throw new StockError(`${unit.code} was not moved: ${error.message}`, error.code);
          throw error;
        }
      }
      if (lines.length > 0) await tx.insert(stockHandlingUnitLines).values(lines.map((l) => ({ unitId, productId: l.productId, lotId: l.lotId, quantity: l.quantity, createdAt: l.createdAt })));
      await tx.update(stockHandlingUnits).set({ binId: toBinId, version: sql`${stockHandlingUnits.version} + 1` }).where(eq(stockHandlingUnits.id, unitId));
      return { code: unit.code, from: from.code, to: to.code, lines: lines.length };
    });
  }

  /** The bin of a place that a scan or a typed code names: by its code, or by the code on its label. */
  async binByCode(companyId: string, locationId: string, scanned: string): Promise<string> {
    const t = scanned.trim();
    const code = (/^qsell:bin:(.+)$/i.exec(t)?.[1] ?? t).trim();
    if (code === '' || code.length > 80) throw new StockError('Scan or type the bin.', 'BAD_INPUT');
    const [bin] = await this.db
      .select({ id: stockBins.id })
      .from(stockBins)
      .where(and(eq(stockBins.companyId, companyId), eq(stockBins.locationId, locationId), eq(stockBins.isActive, true), eq(stockBins.isLeaf, true), or(sql`lower(${stockBins.fullCode}) = lower(${code})`, sql`lower(${stockBins.labelCode}) = lower(${code})`)))
      .limit(1);
    if (bin === undefined) throw new StockError(`No bin ${code.toUpperCase()} could be found in this place.`, 'NOT_FOUND');
    return bin.id;
  }

  /** Takes the unit apart: it is no longer a pallet, and its stock stays in the bin, loose. */
  async dissolve(companyId: string, unitId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockActive(tx, companyId, unitId);
      await tx.delete(stockHandlingUnitLines).where(eq(stockHandlingUnitLines.unitId, unitId));
      await tx.update(stockHandlingUnits).set({ state: 'dissolved', binId: null, dissolvedAt: sql`now()`, version: sql`${stockHandlingUnits.version} + 1` }).where(eq(stockHandlingUnits.id, unitId));
    });
  }

  private async view(where: ReturnType<typeof and>): Promise<UnitView | null> {
    const [u] = await this.db
      .select({ u: stockHandlingUnits, locCode: stockLocations.code, locName: stockLocations.name, binCode: stockBins.fullCode })
      .from(stockHandlingUnits)
      .innerJoin(stockLocations, eq(stockLocations.id, stockHandlingUnits.locationId))
      .leftJoin(stockBins, eq(stockBins.id, stockHandlingUnits.binId))
      .where(where)
      .limit(1);
    if (u === undefined) return null;
    const lines = await this.db
      .select({ id: stockHandlingUnitLines.id, productId: products.id, name: products.name, sku: products.sku, unit: unitsOfMeasure.code, lotId: stockLots.id, lotCode: stockLots.code, expiresOn: stockLots.expiresOn, quantity: sql<number>`${stockHandlingUnitLines.quantity}::float8` })
      .from(stockHandlingUnitLines)
      .innerJoin(products, eq(products.id, stockHandlingUnitLines.productId))
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
      .leftJoin(stockLots, eq(stockLots.id, stockHandlingUnitLines.lotId))
      .where(eq(stockHandlingUnitLines.unitId, u.u.id))
      .orderBy(asc(products.name), asc(stockLots.expiresOn));
    return {
      id: u.u.id,
      code: u.u.code,
      kind: u.u.kind as HandlingKind,
      kindWords: HANDLING_KIND_WORDS[u.u.kind as HandlingKind],
      state: u.u.state as 'active' | 'dissolved',
      locationId: u.u.locationId,
      locationCode: u.locCode,
      locationName: u.locName,
      binId: u.u.binId,
      binCode: u.binCode,
      note: u.u.note,
      version: u.u.version,
      createdAt: u.u.createdAt.toISOString(),
      lines: lines.map((l) => ({ id: l.id, productId: l.productId, productName: l.name, sku: l.sku, unit: l.unit ?? '', lotId: l.lotId, lotCode: l.lotCode, expiresOn: l.expiresOn, quantity: l.quantity })),
    };
  }

  async get(companyId: string, unitId: string): Promise<UnitView> {
    const v = await this.view(and(eq(stockHandlingUnits.id, unitId), eq(stockHandlingUnits.companyId, companyId)));
    if (v === null) throw new StockError('That pallet could not be found.', 'NOT_FOUND');
    return v;
  }

  /** What is in the unit's bin and not yet on any pallet: the stock that can still be put on this one. */
  async looseStock(companyId: string, unitId: string): Promise<{ productId: string; productName: string; sku: string; unit: string; lotId: string | null; lotCode: string | null; expiresOn: string | null; loose: number }[]> {
    const unit = await this.lockActiveRead(companyId, unitId);
    const rows = [...(await this.db.execute<{ product_id: string; name: string; sku: string; unit: string | null; lot_id: string | null; lot_code: string | null; expires_on: string | null; loose: number }>(sql`
      SELECT sb.product_id, p.name, p.sku, um.code AS unit, sb.lot_id, lt.code AS lot_code, lt.expires_on::text AS expires_on,
             (sb.on_hand - coalesce((SELECT sum(l.quantity) FROM stock_handling_unit_lines l JOIN stock_handling_units u ON u.id = l.unit_id
                                      WHERE u.bin_id = sb.bin_id AND u.state = 'active' AND l.product_id = sb.product_id
                                        AND coalesce(l.lot_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(sb.lot_id, '00000000-0000-0000-0000-000000000000'::uuid)), 0))::float8 AS loose
        FROM stock_bin_balances sb JOIN products p ON p.id = sb.product_id LEFT JOIN units_of_measure um ON um.id = p.base_unit_id LEFT JOIN stock_lots lt ON lt.id = sb.lot_id
       WHERE sb.bin_id = ${unit.binId}::uuid AND sb.company_id = ${companyId}::uuid AND sb.on_hand > 0
       ORDER BY p.name, lt.expires_on NULLS LAST LIMIT 200`))];
    return rows.filter((r) => r.loose > 0).map((r) => ({ productId: r.product_id, productName: r.name, sku: r.sku, unit: r.unit ?? '', lotId: r.lot_id, lotCode: r.lot_code, expiresOn: r.expires_on, loose: r.loose }));
  }

  private async lockActiveRead(companyId: string, unitId: string) {
    const [unit] = await this.db.select().from(stockHandlingUnits).where(and(eq(stockHandlingUnits.id, unitId), eq(stockHandlingUnits.companyId, companyId))).limit(1);
    if (unit === undefined) throw new StockError('That pallet could not be found.', 'NOT_FOUND');
    if (unit.state !== 'active' || unit.binId === null) throw new StockError(`${unit.code} has been taken apart.`, 'DISSOLVED');
    return { ...unit, binId: unit.binId };
  }

  /** The unit a scan or a typed code names. */
  async byCode(companyId: string, scanned: string): Promise<UnitView> {
    const code = unitCodeOf(scanned);
    if (code === '' || code.length > 40) throw new StockError('Scan or type the pallet code.', 'BAD_INPUT');
    const v = await this.view(and(eq(stockHandlingUnits.companyId, companyId), sql`lower(${stockHandlingUnits.code}) = lower(${code})`));
    if (v === null) throw new StockError(`No pallet ${code} could be found.`, 'NOT_FOUND');
    return v;
  }

  async page(companyId: string, input: { locationId?: string; query?: string; state?: string; after?: string }): Promise<{ rows: UnitRow[]; nextCursor: string | null }> {
    const q = (input.query ?? '').trim().slice(0, 60);
    const conds = [eq(stockHandlingUnits.companyId, companyId), eq(stockHandlingUnits.state, input.state === 'dissolved' ? 'dissolved' : 'active')];
    if (input.locationId !== undefined && input.locationId !== '') conds.push(eq(stockHandlingUnits.locationId, input.locationId));
    if (q !== '') conds.push(or(ilike(stockHandlingUnits.code, `%${q.replace(/[%_\\]/g, '\\$&')}%`), ilike(stockBins.fullCode, `%${q.replace(/[%_\\]/g, '\\$&')}%`)) ?? sql`true`);
    if (input.after !== undefined && input.after !== '') conds.push(lt(stockHandlingUnits.code, input.after));
    const rows = await this.db
      .select({ u: stockHandlingUnits, locCode: stockLocations.code, binCode: stockBins.fullCode, n: sql<number>`(SELECT count(*) FROM stock_handling_unit_lines l WHERE l.unit_id = ${stockHandlingUnits.id})::int` })
      .from(stockHandlingUnits)
      .innerJoin(stockLocations, eq(stockLocations.id, stockHandlingUnits.locationId))
      .leftJoin(stockBins, eq(stockBins.id, stockHandlingUnits.binId))
      .where(and(...conds))
      .orderBy(desc(stockHandlingUnits.code))
      .limit(PAGE + 1);
    const shown = rows.slice(0, PAGE);
    return {
      rows: shown.map((r) => ({ id: r.u.id, code: r.u.code, kind: r.u.kind as HandlingKind, kindWords: HANDLING_KIND_WORDS[r.u.kind as HandlingKind], state: r.u.state as 'active' | 'dissolved', locationCode: r.locCode, binCode: r.binCode, lines: r.n, note: r.u.note, createdAt: r.u.createdAt.toISOString() })),
      nextCursor: rows.length > PAGE ? (shown[shown.length - 1]?.u.code ?? null) : null,
    };
  }

  /** Pallets and their bins that disagree, in words (the check that the bins and the pallets agree). */
  async disagreements(companyId: string, locationId?: string): Promise<string[]> {
    return await unitDisagreements(this.db, companyId, locationId);
  }
}

