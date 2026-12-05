import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { itemBarcodes, productUnits, products, unitsOfMeasure } from '@/server/db/drizzle/schema';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { isUniqueViolation, SettingsError } from '@/server/domains/settings/errors';
import { randomInt } from 'node:crypto';
import {
  codeProblem,
  internalCode,
  kindOfCode,
  MAX_BARCODES_PER_ITEM,
  normaliseCode,
  type BarcodeHit,
  type BarcodeKind,
  type BarcodeRow,
  type ItemUnit,
} from '@/lib/barcodes';

const NOT_FOUND = 'That item could not be found.';

/**
 * The barcodes of items. A code belongs to one item in a company; the kind is worked out here from the code, and a unit is checked
 * against the item's own units, so nothing the browser sends decides either. Every change is written to the decision log.
 * Design: docs/architecture/item-card.md §4, slice IC-2.
 */
export class ItemBarcodeService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  async list(companyId: string, productId: string): Promise<BarcodeRow[]> {
    const rows = await this.db
      .select({
        id: itemBarcodes.id,
        code: itemBarcodes.code,
        kind: itemBarcodes.kind,
        isPrimary: itemBarcodes.isPrimary,
        unitId: itemBarcodes.unitId,
        unitCode: unitsOfMeasure.code,
        note: itemBarcodes.note,
      })
      .from(itemBarcodes)
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, itemBarcodes.unitId))
      .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.productId, productId)))
      .orderBy(sql`${itemBarcodes.isPrimary} DESC`, asc(itemBarcodes.createdAt), asc(itemBarcodes.code));
    return rows.map((r) => ({ ...r, kind: r.kind as BarcodeKind }));
  }

  /** The item, and its unit, that a code stands for. A deleted item is not found: its code is held, but nothing can be sold or counted by it. */
  async find(companyId: string, raw: string): Promise<BarcodeHit | null> {
    const code = normaliseCode(raw);
    if (code === '' || code.length > 48) return null;
    const [hit] = await this.db
      .select({
        barcodeId: itemBarcodes.id,
        productId: products.id,
        name: products.name,
        sku: products.sku,
        unitId: itemBarcodes.unitId,
        unitCode: unitsOfMeasure.code,
        perBase: productUnits.qtyPerBase,
      })
      .from(itemBarcodes)
      .innerJoin(products, eq(products.id, itemBarcodes.productId))
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, itemBarcodes.unitId))
      .leftJoin(productUnits, and(eq(productUnits.productId, itemBarcodes.productId), eq(productUnits.unitId, itemBarcodes.unitId)))
      .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.code, code), sql`${products.deletedAt} IS NULL`))
      .limit(1);
    if (hit === undefined) return null;
    return {
      barcodeId: hit.barcodeId,
      productId: hit.productId,
      name: hit.name,
      sku: hit.sku,
      unitId: hit.unitId,
      unitCode: hit.unitCode,
      qtyPerBase: hit.perBase === null ? 1 : Number(hit.perBase),
    };
  }

  /** The units an item can be counted in: its base unit first, then its other units. A barcode may stand for any of them. */
  async units(productId: string): Promise<ItemUnit[]> {
    const [product] = await this.db
      .select({ baseUnitId: products.baseUnitId })
      .from(products)
      .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
      .limit(1);
    if (product === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
    const others = await this.db
      .select({ id: unitsOfMeasure.id, code: unitsOfMeasure.code, name: unitsOfMeasure.name, perBase: productUnits.qtyPerBase })
      .from(productUnits)
      .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
      .where(eq(productUnits.productId, productId))
      .orderBy(asc(unitsOfMeasure.code));
    const base = await this.db
      .select({ id: unitsOfMeasure.id, code: unitsOfMeasure.code, name: unitsOfMeasure.name })
      .from(unitsOfMeasure)
      .where(eq(unitsOfMeasure.id, product.baseUnitId))
      .limit(1);
    return [...base.map((b) => ({ ...b, perBase: 1, isBase: true })), ...others.map((o) => ({ ...o, perBase: Number(o.perBase), isBase: false }))];
  }

  async add(
    companyId: string,
    productId: string,
    input: { code: unknown; unitId?: unknown; note?: unknown; makePrimary?: unknown },
    actor: string,
  ): Promise<BarcodeRow[]> {
    if (typeof input.code !== 'string') throw new SettingsError('Enter the barcode.', 'INVALID');
    const code = normaliseCode(input.code);
    const problem = codeProblem(code);
    if (problem !== null) throw new SettingsError(problem, 'INVALID');
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > 200) throw new SettingsError('A note is at most 200 characters.', 'INVALID');
    const unitId = typeof input.unitId === 'string' && input.unitId !== '' ? input.unitId : null;

    await this.db.transaction(async (tx) => {
      const [product] = await tx
        .select({ id: products.id, name: products.name, baseUnitId: products.baseUnitId })
        .from(products)
        .where(and(eq(products.id, productId), sql`${products.deletedAt} IS NULL`))
        .for('update')
        .limit(1);
      if (product === undefined) throw new SettingsError(NOT_FOUND, 'NOT_FOUND');
      if (unitId !== null && unitId !== product.baseUnitId) {
        const [own] = await tx
          .select({ id: productUnits.id })
          .from(productUnits)
          .where(and(eq(productUnits.productId, productId), eq(productUnits.unitId, unitId)))
          .limit(1);
        if (own === undefined) throw new SettingsError("That unit is not one of this item's units. Add it to the item first.", 'INVALID');
      }
      const held = await tx
        .select({ id: itemBarcodes.id, isPrimary: itemBarcodes.isPrimary })
        .from(itemBarcodes)
        .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.productId, productId)));
      if (held.length >= MAX_BARCODES_PER_ITEM) throw new SettingsError(`An item may have at most ${String(MAX_BARCODES_PER_ITEM)} barcodes.`, 'INVALID');
      const primary = input.makePrimary === true || held.length === 0;
      if (primary && held.some((h) => h.isPrimary)) {
        await tx.update(itemBarcodes).set({ isPrimary: false }).where(and(eq(itemBarcodes.productId, productId), eq(itemBarcodes.isPrimary, true)));
      }
      try {
        // A savepoint: a refused insert must not spoil the transaction before the holder is looked up.
        await tx.transaction(async (inner) => {
          await inner.insert(itemBarcodes).values({ companyId, productId, unitId, code, kind: kindOfCode(code), isPrimary: primary, note, createdBy: actor });
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const [holder] = await tx
          .select({ productId: itemBarcodes.productId, name: products.name, deletedAt: products.deletedAt })
          .from(itemBarcodes)
          .innerJoin(products, eq(products.id, itemBarcodes.productId))
          .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.code, code)))
          .limit(1);
        if (holder === undefined) throw error;
        if (holder.productId === productId) throw new SettingsError('This item already has that barcode.', 'DUPLICATE');
        throw new SettingsError(
          holder.deletedAt === null ? `That barcode is already on ${holder.name}. A barcode can belong to one item only.` : `That barcode is held by ${holder.name}, which is in the trash. Restore it or remove it for good first.`,
          'DUPLICATE',
        );
      }
      await this.decisionLog.record(
        { companyId, subject: { type: 'product', id: productId }, action: 'barcodes.added', actor: { type: 'user', id: actor }, to: code, inputs: { unitId, primary } },
        tx,
      );
    });
    return await this.list(companyId, productId);
  }

  /**
   * Makes a code of the shop's own for an item that has none, and adds it as any other code (so every rule of {@link add} holds). The
   * code is an EAN-13 in the range kept for use inside one business, ten random digits long; the rare clash with a code already held is
   * simply tried again.
   */
  async generate(companyId: string, productId: string, input: { unitId?: unknown; note?: unknown; makePrimary?: unknown }, actor: string): Promise<BarcodeRow[]> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const digits = Array.from({ length: 10 }, () => String(randomInt(0, 10))).join('');
      try {
        return await this.add(companyId, productId, { ...input, code: internalCode(digits) }, actor);
      } catch (error) {
        const clash = error instanceof SettingsError && error.code === 'DUPLICATE' && !error.message.startsWith('This item already has');
        if (!clash) throw error;
      }
    }
    throw new SettingsError('A code could not be made just now. Try again.', 'CONFLICT');
  }

  /** Takes a barcode off the item. When the main one goes, the oldest that is left becomes the main one, so a labelled item always has one. */
  async remove(companyId: string, id: string, actor: string): Promise<BarcodeRow[]> {
    const productId = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ productId: itemBarcodes.productId, code: itemBarcodes.code, isPrimary: itemBarcodes.isPrimary })
        .from(itemBarcodes)
        .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.id, id)))
        .for('update')
        .limit(1);
      if (row === undefined) throw new SettingsError('That barcode could not be found.', 'NOT_FOUND');
      await tx.delete(itemBarcodes).where(eq(itemBarcodes.id, id));
      if (row.isPrimary) {
        const [next] = await tx
          .select({ id: itemBarcodes.id })
          .from(itemBarcodes)
          .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.productId, row.productId), ne(itemBarcodes.id, id)))
          .orderBy(asc(itemBarcodes.createdAt), asc(itemBarcodes.code))
          .limit(1);
        if (next !== undefined) await tx.update(itemBarcodes).set({ isPrimary: true }).where(eq(itemBarcodes.id, next.id));
      }
      await this.decisionLog.record(
        { companyId, subject: { type: 'product', id: row.productId }, action: 'barcodes.removed', actor: { type: 'user', id: actor }, from: row.code },
        tx,
      );
      return row.productId;
    });
    return await this.list(companyId, productId);
  }

  async setPrimary(companyId: string, id: string, actor: string): Promise<BarcodeRow[]> {
    const productId = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ productId: itemBarcodes.productId, code: itemBarcodes.code, isPrimary: itemBarcodes.isPrimary })
        .from(itemBarcodes)
        .where(and(eq(itemBarcodes.companyId, companyId), eq(itemBarcodes.id, id)))
        .for('update')
        .limit(1);
      if (row === undefined) throw new SettingsError('That barcode could not be found.', 'NOT_FOUND');
      if (!row.isPrimary) {
        await tx.update(itemBarcodes).set({ isPrimary: false }).where(and(eq(itemBarcodes.productId, row.productId), eq(itemBarcodes.isPrimary, true)));
        await tx.update(itemBarcodes).set({ isPrimary: true }).where(eq(itemBarcodes.id, id));
        await this.decisionLog.record(
          { companyId, subject: { type: 'product', id: row.productId }, action: 'barcodes.made_main', actor: { type: 'user', id: actor }, to: row.code },
          tx,
        );
      }
      return row.productId;
    });
    return await this.list(companyId, productId);
  }
}
