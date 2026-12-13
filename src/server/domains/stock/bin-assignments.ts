import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { baseUnitCodes } from '@/server/domains/units/product-units';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  categories,
  products,
  stockBinAssignments,
  stockCategoryBins,
  stockBins,
  stockBinTypes,
  stockLocations,
} from '@/server/db/drizzle/schema';
import {
  ASSIGNMENT_ROLE_WORDS,
  checkAssignment,
  type AssignmentInput,
  type AssignmentRole,
  type CheckedAssignment,
} from '@/lib/bins-assignments';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import { afterCursor, matching, pageOf, PAGE_SIZE } from '@/server/domains/settings/paging';
import { has } from '@/lib/values';
import { StockError } from './errors';

/** The name of the constraint a unique-key violation broke, however deep the driver wrapped it. */
const brokenConstraint = (error: unknown): string | null => {
  for (
    let e: unknown = error, depth = 0;
    typeof e === 'object' && e !== null && depth < 4;
    e = (e as { cause?: unknown }).cause, depth++
  ) {
    if ((e as { code?: unknown }).code === '23505') {
      const name =
        (e as { constraint_name?: unknown; constraint?: unknown }).constraint_name ??
        (e as { constraint?: unknown }).constraint;
      return typeof name === 'string' ? name : '';
    }
  }
  return null;
};

export interface AssignmentView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  /** The unit the product is counted in; the refill levels are in it. */
  unit: string;
  binId: string;
  binCode: string;
  binTypeName: string;
  role: AssignmentRole;
  minQuantity: number | null;
  maxQuantity: number | null;
  fixed: boolean;
  version: number;
  binActive: boolean;
}

/**
 * Which product belongs in which bin of a location: pick faces with their refill levels, default bins and preferred bins.
 * Design: docs/architecture/bins-and-putaway.md §4.5. Nothing here moves stock; the rules that use these arrive with put-away.
 */
export class BinAssignmentService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisionLog: DecisionLog,
  ) {}

  async page(
    companyId: string,
    locationId: string,
    input: { query?: string; role?: string; cursor?: string | null },
  ): Promise<{ rows: AssignmentView[]; nextCursor: string | null }> {
    const query = (input.query ?? '').trim().slice(0, 60);
    const role =
      input.role === 'pick_face' || input.role === 'default' || input.role === 'preferred'
        ? input.role
        : null;
    const conditions: (SQL | undefined)[] = [
      eq(stockBinAssignments.companyId, companyId),
      eq(stockBinAssignments.locationId, locationId),
      role === null ? undefined : eq(stockBinAssignments.role, role),
      matching(query, [products.name, products.sku, stockBins.fullCode]),
      afterCursor(input.cursor, products.name, stockBinAssignments.id),
    ];
    const rows = await this.db
      .select({
        a: stockBinAssignments,
        productName: products.name,
        sku: products.sku,
        binCode: stockBins.fullCode,
        binActive: stockBins.isActive,
        typeName: stockBinTypes.name,
      })
      .from(stockBinAssignments)
      .innerJoin(products, eq(products.id, stockBinAssignments.productId))
      .innerJoin(stockBins, eq(stockBins.id, stockBinAssignments.binId))
      .leftJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
      .where(and(...conditions))
      .orderBy(asc(products.name), asc(stockBinAssignments.id))
      .limit(PAGE_SIZE + 1);
    const page = pageOf(rows, PAGE_SIZE, (r) => ({ k: r.productName, id: r.a.id }));
    const unitOf = await baseUnitCodes(this.db, page.rows.map((r) => r.a.productId));
    return {
      rows: page.rows.map(({ a, productName, sku, binCode, binActive, typeName }) => ({
        id: a.id,
        productId: a.productId,
        productName,
        sku,
        unit: unitOf.get(a.productId) ?? '',
        binId: a.binId,
        binCode,
        binTypeName: typeName ?? 'Bin',
        role: a.role as AssignmentRole,
        minQuantity: a.minQuantity,
        maxQuantity: a.maxQuantity,
        fixed: a.fixed,
        version: a.version,
        binActive,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** The bin must be a live place that can hold stock, in this location, of a type that suits the role. */
  private async checkBin(
    companyId: string,
    locationId: string,
    binId: unknown,
    role: AssignmentRole,
  ) {
    if (typeof binId !== 'string') throw new StockError('Choose the bin.', 'BAD_ASSIGNMENT');
    const [row] = await this.db
      .select({ bin: stockBins, type: stockBinTypes })
      .from(stockBins)
      .innerJoin(stockBinTypes, eq(stockBinTypes.id, stockBins.binTypeId))
      .where(
        and(
          eq(stockBins.companyId, companyId),
          eq(stockBins.locationId, locationId),
          eq(stockBins.id, binId),
          eq(stockBins.isLeaf, true),
          eq(stockBins.isSystem, false),
        ),
      )
      .limit(1);
    if (row === undefined)
      throw new StockError('That bin could not be found in this location.', 'NOT_FOUND');
    if (!row.bin.isActive)
      throw new StockError(`${row.bin.fullCode} is retired. Bring it back first.`, 'RETIRED');
    if (role === 'pick_face' && !row.type.allowsPick)
      throw new StockError(
        `${row.bin.fullCode} is a ${row.type.name.toLowerCase()} bin, and orders are not picked from that type. Choose a bin type that allows picking.`,
        'BAD_BIN_TYPE',
      );
    if (role !== 'pick_face' && !row.type.allowsPutaway && !row.type.allowsReceipt)
      throw new StockError(
        `${row.bin.fullCode} is a ${row.type.name.toLowerCase()} bin, and stock is not put there. Choose another bin.`,
        'BAD_BIN_TYPE',
      );
    return row.bin;
  }

  private words(constraint: string | null, role: AssignmentRole): StockError | null {
    if (constraint === null) return null;
    if (constraint.includes('one_default'))
      return new StockError(
        'This product already has a default bin in this location. Change that one instead.',
        'DUPLICATE',
      );
    if (constraint.includes('one_pick_face'))
      return new StockError('That bin is already the pick face of another product.', 'DUPLICATE');
    if (constraint.includes('product_bin'))
      return new StockError(
        `This product is already assigned to that bin. Change the existing line instead of adding a ${ASSIGNMENT_ROLE_WORDS[role].toLowerCase()}.`,
        'DUPLICATE',
      );
    return new StockError('That assignment already exists.', 'DUPLICATE');
  }

  async create(
    companyId: string,
    locationId: string,
    input: AssignmentInput & { productId: unknown; binId: unknown },
    actor: string,
  ): Promise<{ id: string }> {
    const checked = checkAssignment(input);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_ASSIGNMENT');
    const a = checked.assignment;
    const [location] = await this.db
      .select({ id: stockLocations.id })
      .from(stockLocations)
      .where(and(eq(stockLocations.companyId, companyId), eq(stockLocations.id, locationId)))
      .limit(1);
    if (location === undefined)
      throw new StockError('That location could not be found.', 'NOT_FOUND');
    if (typeof input.productId !== 'string' || !has(input.productId))
      throw new StockError('Choose the product.', 'BAD_ASSIGNMENT');
    const [product] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.id, input.productId),
          isNull(products.deletedAt),
          eq(products.inventoryKind, 'inventory'),
        ),
      )
      .limit(1);
    if (product === undefined)
      throw new StockError(
        'That product could not be found, or it is not one that is held in stock.',
        'NOT_FOUND',
      );
    const bin = await this.checkBin(companyId, locationId, input.binId, a.role);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(stockBinAssignments)
          .values({
            companyId,
            locationId,
            productId: product.id,
            binId: bin.id,
            role: a.role,
            minQuantity: a.minQuantity,
            maxQuantity: a.maxQuantity,
            fixed: a.fixed,
          })
          .returning({ id: stockBinAssignments.id });
        if (row === undefined)
          throw new StockError('The assignment could not be saved.', 'NOT_SAVED');
        await this.decisionLog.record(
          {
            companyId,
            subject: { type: 'stock_location', id: locationId },
            action: 'stock.bins.assigned',
            actor: { type: 'user', id: actor },
            inputs: { productId: product.id, bin: bin.fullCode, role: a.role },
            outcome: { min: a.minQuantity, max: a.maxQuantity },
          },
          tx,
        );
        return row;
      });
    } catch (error) {
      throw this.words(brokenConstraint(error), a.role) ?? error;
    }
  }

  /** Changes the role and levels of an assignment. The product and the bin stay; to move a product, remove the line and add another. */
  async update(
    companyId: string,
    id: string,
    version: unknown,
    input: AssignmentInput,
    actor: string,
  ): Promise<void> {
    const checked: { ok: true; assignment: CheckedAssignment } | { ok: false; error: string } =
      checkAssignment(input);
    if (!checked.ok) throw new StockError(checked.error, 'BAD_ASSIGNMENT');
    const a = checked.assignment;
    if (typeof version !== 'number' || !Number.isInteger(version))
      throw new StockError('Reload the page and try again.', 'STALE');
    const [current] = await this.db
      .select()
      .from(stockBinAssignments)
      .where(and(eq(stockBinAssignments.companyId, companyId), eq(stockBinAssignments.id, id)))
      .limit(1);
    if (current === undefined)
      throw new StockError('That assignment could not be found.', 'NOT_FOUND');
    const bin = await this.checkBin(companyId, current.locationId, current.binId, a.role);
    try {
      const done = await this.db.transaction(async (tx) => {
        const rows = await tx
          .update(stockBinAssignments)
          .set({
            role: a.role,
            minQuantity: a.minQuantity,
            maxQuantity: a.maxQuantity,
            fixed: a.fixed,
            version: sql`${stockBinAssignments.version} + 1`,
            updatedAt: sql`now()`,
          })
          .where(and(eq(stockBinAssignments.id, id), eq(stockBinAssignments.version, version)))
          .returning({ id: stockBinAssignments.id });
        if (rows.length === 0) return false;
        await this.decisionLog.record(
          {
            companyId,
            subject: { type: 'stock_location', id: current.locationId },
            action: 'stock.bins.assignment_changed',
            actor: { type: 'user', id: actor },
            inputs: { productId: current.productId, bin: bin.fullCode, role: a.role },
            outcome: { min: a.minQuantity, max: a.maxQuantity },
          },
          tx,
        );
        return true;
      });
      if (!done)
        throw new StockError(
          'Someone else changed this line while you were editing. Reload the page to see their change.',
          'STALE',
        );
    } catch (error) {
      throw this.words(brokenConstraint(error), a.role) ?? error;
    }
  }

  /** Takes a line away. It says only where a product belongs; no stock or history points at it. */
  async remove(companyId: string, id: string, actor: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .delete(stockBinAssignments)
        .where(and(eq(stockBinAssignments.companyId, companyId), eq(stockBinAssignments.id, id)))
        .returning({
          locationId: stockBinAssignments.locationId,
          productId: stockBinAssignments.productId,
          binId: stockBinAssignments.binId,
          role: stockBinAssignments.role,
        });
      const gone = rows[0];
      if (gone === undefined)
        throw new StockError('That assignment could not be found.', 'NOT_FOUND');
      await this.decisionLog.record(
        {
          companyId,
          subject: { type: 'stock_location', id: gone.locationId },
          action: 'stock.bins.unassigned',
          actor: { type: 'user', id: actor },
          inputs: { productId: gone.productId, role: gone.role },
        },
        tx,
      );
    });
  }

  /** The bin each category's products go to in a location when they have no bin of their own. */
  async categoryBins(companyId: string, locationId: string): Promise<{ id: string; categoryId: string; categoryName: string; binId: string; binCode: string }[]> {
    const rows = await this.db
      .select({ id: stockCategoryBins.id, categoryId: stockCategoryBins.categoryId, categoryName: categories.name, binId: stockCategoryBins.binId, binCode: stockBins.fullCode })
      .from(stockCategoryBins)
      .innerJoin(categories, eq(categories.id, stockCategoryBins.categoryId))
      .innerJoin(stockBins, eq(stockBins.id, stockCategoryBins.binId))
      .where(and(eq(stockCategoryBins.companyId, companyId), eq(stockCategoryBins.locationId, locationId)))
      .orderBy(asc(categories.name))
      .limit(500);
    return rows;
  }

  /** Sets, or changes, the bin a category goes to. One per category and location. */
  async setCategoryBin(companyId: string, locationId: string, categoryId: unknown, binId: unknown, actor: string): Promise<{ id: string }> {
    if (typeof categoryId !== 'string' || categoryId === '') throw new StockError('Choose the category.', 'BAD_ASSIGNMENT');
    const [category] = await this.db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (category === undefined) throw new StockError('That category could not be found.', 'NOT_FOUND');
    const bin = await this.checkBin(companyId, locationId, binId, 'default');
    return await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(stockCategoryBins)
        .values({ companyId, locationId, categoryId, binId: bin.id, createdBy: actor })
        .onConflictDoUpdate({ target: [stockCategoryBins.locationId, stockCategoryBins.categoryId], set: { binId: bin.id, createdBy: actor } })
        .returning({ id: stockCategoryBins.id });
      if (row === undefined) throw new StockError('The bin could not be saved.', 'NOT_SAVED');
      await this.decisionLog.record(
        { companyId, subject: { type: 'stock_location', id: locationId }, action: 'stock.bins.category_bin_set', actor: { type: 'user', id: actor }, inputs: { categoryId, bin: bin.fullCode } },
        tx,
      );
      return row;
    });
  }

  async removeCategoryBin(companyId: string, id: string, actor: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [gone] = await tx
        .delete(stockCategoryBins)
        .where(and(eq(stockCategoryBins.companyId, companyId), eq(stockCategoryBins.id, id)))
        .returning({ locationId: stockCategoryBins.locationId, categoryId: stockCategoryBins.categoryId });
      if (gone === undefined) throw new StockError('That line could not be found.', 'NOT_FOUND');
      await this.decisionLog.record(
        { companyId, subject: { type: 'stock_location', id: gone.locationId }, action: 'stock.bins.category_bin_removed', actor: { type: 'user', id: actor }, inputs: { categoryId: gone.categoryId } },
        tx,
      );
    });
  }
}
