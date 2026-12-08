import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  products,
  stockAdjustmentReasons,
  stockAdjustmentSettings,
  stockBinBalances,
  stockBins,
  stockDocumentLines,
  stockDocuments,
  stockLocations,
  stockLots,
  unitsOfMeasure,
  productUnits,
  type StockDocumentLineRow,
  type StockDocumentRow,
  type StockLocationRow,
} from '@/server/db/drizzle/schema';
import {
  ADJUST_MODES,
  approvalVerdict,
  changeValue,
  DEFAULT_POLICY,
  isAdjustMode,
  isGainCostRule,
  isReasonDirection,
  lineDelta,
  lineProblems,
  MAX_ADJUSTMENT_LINES,
  reasonCodeProblem,
  STARTER_REASONS,
  toBaseQuantity,
  type AdjustMode,
  type AdjustmentPolicy,
  type AdjustmentReason,
  type ApprovalVerdict,
} from '@/lib/stock-adjustments';
import { quantityProblem } from '@/lib/unit-rules';
import { isLedgerModeIn } from './settings';
import { StockError } from './errors';
import { cleanReason, documentLines, journalChange, lockDocument, logStep, mustBe, nextNumber, touch, type DocActor, type DocumentDeps, type Tx } from './documents';

const round3 = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface AdjustLineInput {
  productId: string;
  mode: AdjustMode;
  /** What was typed, in the unit chosen. */
  quantity: number;
  /** The unit it was typed in; empty means the item's base unit. */
  unitId: string | null;
  reasonCode: string;
  note: string;
  /** Cost per base unit for stock added. */
  unitCost: number | null;
  binId: string | null;
  lotCode: string | null;
  lotExpiresOn: string | null;
}

export interface AdjustInput {
  id: string | null;
  locationId: string | null;
  reasonCode: string;
  note: string;
  /** The version the person was looking at, so two people cannot overwrite each other. */
  version: number | null;
  lines: AdjustLineInput[];
}

/** One line as it would post now: the figures, and what stops it. */
export interface AdjustLineResult {
  index: number;
  lineId: string | null;
  productId: string;
  productName: string;
  baseUnit: string;
  enteredUnit: string;
  mode: AdjustMode;
  entered: number;
  /** The amount in the item's base unit (for set, the figure to set to). */
  base: number;
  onHand: number;
  reserved: number;
  delta: number;
  after: number;
  unitCost: number;
  value: number;
  reasonCode: string;
  reasonName: string;
  binId: string | null;
  binCode: string | null;
  lotCode: string | null;
  tracked: boolean;
  note: string;
  /** The unit it was typed in (null: the item's base unit), the cost typed for stock added, and the expiry typed for a batch. */
  unitId: string | null;
  costGiven: number | null;
  lotExpiresOn: string | null;
  problems: string[];
}

export interface AdjustPreview {
  /** Whether the location keeps stock in bins (track or directed), so the screen offers a bin and a batch. */
  binMode: string;
  lines: AdjustLineResult[];
  verdict: ApprovalVerdict;
  problems: string[];
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/** What the browser sent, as plain checked values. A line that makes no sense is refused in words, never guessed at. */
export function readAdjustInput(raw: unknown): AdjustInput {
  const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const lines = Array.isArray(r.lines) ? r.lines : [];
  if (lines.length > MAX_ADJUSTMENT_LINES) throw new StockError(`An adjustment can have up to ${String(MAX_ADJUSTMENT_LINES)} lines. Split it in two.`, 'TOO_MANY_LINES');
  const locationId = text(r.locationId, 60);
  if (locationId !== '' && !UUID.test(locationId)) throw new StockError('That location could not be found.', 'NOT_FOUND');
  const id = text(r.id, 60);
  if (id !== '' && !UUID.test(id)) throw new StockError('That adjustment could not be found.', 'NOT_FOUND');
  return {
    id: id === '' ? null : id,
    locationId: locationId === '' ? null : locationId,
    reasonCode: text(r.reasonCode, 40).toUpperCase(),
    note: text(r.note, 500),
    version: num(r.version),
    lines: lines.map((entry, n) => {
      const l = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
      const productId = text(l.productId, 80);
      if (productId === '') throw new StockError(`Line ${String(n + 1)}: choose an item.`, 'BAD_LINE');
      if (!isAdjustMode(l.mode)) throw new StockError(`Line ${String(n + 1)}: choose more, less, or set to.`, 'BAD_LINE');
      const quantity = num(l.quantity);
      if (quantity === null || quantity < 0) throw new StockError(`Line ${String(n + 1)}: write the quantity as a number.`, 'BAD_LINE');
      const unitId = text(l.unitId, 60);
      if (unitId !== '' && !UUID.test(unitId)) throw new StockError(`Line ${String(n + 1)}: that unit could not be found.`, 'BAD_LINE');
      const binId = text(l.binId, 60);
      if (binId !== '' && !UUID.test(binId)) throw new StockError(`Line ${String(n + 1)}: that bin could not be found.`, 'BAD_LINE');
      const cost = l.unitCost === undefined || l.unitCost === null || l.unitCost === '' ? null : num(l.unitCost);
      if (l.unitCost !== undefined && l.unitCost !== null && l.unitCost !== '' && cost === null) throw new StockError(`Line ${String(n + 1)}: write the cost as a number.`, 'BAD_LINE');
      const expires = text(l.lotExpiresOn, 12);
      if (expires !== '' && !DAY.test(expires)) throw new StockError(`Line ${String(n + 1)}: write the expiry as a date.`, 'BAD_LINE');
      return {
        productId,
        mode: l.mode,
        quantity,
        unitId: unitId === '' ? null : unitId,
        reasonCode: text(l.reasonCode, 40).toUpperCase(),
        note: text(l.note, 300),
        unitCost: cost,
        binId: binId === '' ? null : binId,
        lotCode: text(l.lotCode, 60) === '' ? null : text(l.lotCode, 60),
        lotExpiresOn: expires === '' ? null : expires,
      };
    }),
  };
}

const toReason = (r: typeof stockAdjustmentReasons.$inferSelect): AdjustmentReason & { id: string; sortOrder: number } => ({
  id: r.id,
  code: r.code,
  name: r.name,
  direction: isReasonDirection(r.direction) ? r.direction : 'either',
  requiresNote: r.requiresNote,
  requiresApproval: r.requiresApproval,
  allowancePercent: Number(r.allowancePercent),
  asWriteOff: r.asWriteOff,
  isActive: r.isActive,
  sortOrder: r.sortOrder,
});

export type StoredReason = ReturnType<typeof toReason>;

/**
 * Putting stock right, one document at a time: more, less or "set to what is really there", in any unit of the item, with a reason, at
 * a location (and bin and batch where they are used). Whether a second person must agree comes from the company's policy and reasons.
 * Design: docs/architecture/stock-adjustments.md.
 */
export class AdjustmentService {
  constructor(private readonly deps: DocumentDeps) {}

  // ── Policy and reasons ──────────────────────────────────────────────────

  async policy(companyId: string, tx: Pick<Tx, 'select'> = this.deps.db): Promise<AdjustmentPolicy & { updatedAt: string | null }> {
    const [s] = await tx.select().from(stockAdjustmentSettings).where(eq(stockAdjustmentSettings.companyId, companyId)).limit(1);
    if (s === undefined) return { ...DEFAULT_POLICY, updatedAt: null };
    return {
      alwaysApprove: s.alwaysApprove,
      approvalGainValue: Number(s.approvalGainValue),
      approvalLossValue: Number(s.approvalLossValue),
      approverMustDiffer: s.approverMustDiffer,
      otherUnits: s.otherUnits,
      allowSetMode: s.allowSetMode,
      gainCostRule: isGainCostRule(s.gainCostRule) ? s.gainCostRule : 'item_cost',
      requireNote: s.requireNote,
      allowBelowReserved: s.allowBelowReserved,
      postWhenReady: s.postWhenReady,
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  /** Saves what was sent; a choice left out stays as it was, and one that is not a real choice is refused. */
  async savePolicy(companyId: string, actor: DocActor, raw: unknown): Promise<AdjustmentPolicy> {
    const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    const now = await this.policy(companyId);
    const flag = (key: keyof AdjustmentPolicy): boolean => {
      const v = r[key];
      if (v === undefined) return now[key] as boolean;
      if (typeof v !== 'boolean') throw new StockError('Choose yes or no for each switch.', 'BAD_POLICY');
      return v;
    };
    const money = (key: 'approvalGainValue' | 'approvalLossValue'): number => {
      const v = r[key];
      if (v === undefined) return now[key];
      const n = num(v);
      if (n === null || n < 0 || n > 99_999_999_999) throw new StockError('A limit is an amount of 0 or more. Write 0 for no limit.', 'BAD_POLICY');
      return Math.round(n * 100) / 100;
    };
    const rule = r.gainCostRule === undefined ? now.gainCostRule : r.gainCostRule;
    if (!isGainCostRule(rule)) throw new StockError('Choose how the cost of stock added is found.', 'BAD_POLICY');
    const next: AdjustmentPolicy = {
      alwaysApprove: flag('alwaysApprove'),
      approvalGainValue: money('approvalGainValue'),
      approvalLossValue: money('approvalLossValue'),
      approverMustDiffer: flag('approverMustDiffer'),
      otherUnits: flag('otherUnits'),
      allowSetMode: flag('allowSetMode'),
      gainCostRule: rule,
      requireNote: flag('requireNote'),
      allowBelowReserved: flag('allowBelowReserved'),
      postWhenReady: flag('postWhenReady'),
    };
    const values = { ...next, approvalGainValue: String(next.approvalGainValue), approvalLossValue: String(next.approvalLossValue), updatedBy: actor.id };
    await this.deps.db
      .insert(stockAdjustmentSettings)
      .values({ companyId, ...values })
      .onConflictDoUpdate({ target: stockAdjustmentSettings.companyId, set: { ...values, updatedAt: new Date() } });
    return next;
  }

  /** The company's reasons, in their order. The first time, the starting list is written. */
  async reasons(companyId: string, options: { stopped?: boolean } = {}): Promise<StoredReason[]> {
    const read = async () => await this.deps.db.select().from(stockAdjustmentReasons).where(eq(stockAdjustmentReasons.companyId, companyId)).orderBy(asc(stockAdjustmentReasons.sortOrder), asc(stockAdjustmentReasons.name));
    let rows = await read();
    if (rows.length === 0) {
      await this.deps.db
        .insert(stockAdjustmentReasons)
        .values(STARTER_REASONS.map((r, i) => ({ companyId, code: r.code, name: r.name, direction: r.direction, requiresNote: r.requiresNote, requiresApproval: r.requiresApproval, allowancePercent: String(r.allowancePercent), asWriteOff: r.asWriteOff, isActive: true, sortOrder: (i + 1) * 10 })))
        .onConflictDoNothing();
      rows = await read();
    }
    return rows.map(toReason).filter((r) => options.stopped === true || r.isActive);
  }

  /** Adds a reason or changes one. The code of a reason never changes once it exists, since documents refer to it. */
  async saveReason(companyId: string, raw: unknown): Promise<StoredReason> {
    const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    const code = text(r.code, 30).toUpperCase();
    const name = text(r.name, 60);
    if (name === '') throw new StockError('Give the reason a name people will recognise.', 'BAD_REASON');
    if (!isReasonDirection(r.direction)) throw new StockError('Say whether it is for stock added, stock lost, or either.', 'BAD_REASON');
    const allowance = r.allowancePercent === undefined ? 0 : num(r.allowancePercent);
    if (allowance === null || allowance < 0 || allowance > 100) throw new StockError('The allowance is a percentage from 0 to 100.', 'BAD_REASON');
    if (allowance > 0 && r.direction === 'gain') throw new StockError('An allowance is for losses, so it cannot be set on a reason for stock added.', 'BAD_REASON');
    const flag = (v: unknown): boolean => v === true;
    await this.reasons(companyId, { stopped: true });
    const [found] = await this.deps.db.select().from(stockAdjustmentReasons).where(and(eq(stockAdjustmentReasons.companyId, companyId), eq(stockAdjustmentReasons.code, code))).limit(1);
    const values = { name, direction: r.direction, requiresNote: flag(r.requiresNote), requiresApproval: flag(r.requiresApproval), allowancePercent: String(Math.round(allowance * 100) / 100), asWriteOff: flag(r.asWriteOff) && r.direction !== 'gain' };
    if (found === undefined) {
      const problem = reasonCodeProblem(code);
      if (problem !== null) throw new StockError(problem, 'BAD_REASON');
      const [last] = await this.deps.db.select({ n: sql<number>`COALESCE(max(${stockAdjustmentReasons.sortOrder}), 0)::int` }).from(stockAdjustmentReasons).where(eq(stockAdjustmentReasons.companyId, companyId));
      const [made] = await this.deps.db.insert(stockAdjustmentReasons).values({ companyId, code, ...values, sortOrder: (last?.n ?? 0) + 10 }).returning();
      if (made === undefined) throw new StockError('The reason could not be saved.', 'BAD_REASON');
      return toReason(made);
    }
    const [changed] = await this.deps.db.update(stockAdjustmentReasons).set({ ...values, updatedAt: new Date() }).where(eq(stockAdjustmentReasons.id, found.id)).returning();
    if (changed === undefined) throw new StockError('That reason could not be found.', 'NOT_FOUND');
    return toReason(changed);
  }

  /** Stops a reason, or brings it back. A stopped reason stays on the documents that used it. */
  async setReasonActive(companyId: string, code: unknown, active: unknown): Promise<void> {
    if (typeof code !== 'string' || typeof active !== 'boolean') throw new StockError('That reason could not be found.', 'NOT_FOUND');
    const done = await this.deps.db.update(stockAdjustmentReasons).set({ isActive: active, updatedAt: new Date() }).where(and(eq(stockAdjustmentReasons.companyId, companyId), eq(stockAdjustmentReasons.code, code))).returning({ id: stockAdjustmentReasons.id });
    if (done.length === 0) throw new StockError('That reason could not be found.', 'NOT_FOUND');
  }

  // ── Working out lines ───────────────────────────────────────────────────

  private async place(tx: Tx, companyId: string, locationId: string | null, ledgerOn: boolean): Promise<StockLocationRow | null> {
    if (!ledgerOn) return null;
    if (locationId === null) throw new StockError('Choose the location the stock is at.', 'NO_LOCATION');
    const [loc] = await tx.select().from(stockLocations).where(and(eq(stockLocations.id, locationId), eq(stockLocations.companyId, companyId))).limit(1);
    if (loc === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
    if (!loc.isActive || loc.kind === 'transit') throw new StockError(`${loc.name} cannot take an adjustment.`, 'INACTIVE');
    return loc;
  }

  /**
   * Every line as it would post right now. Reads the live balances, so it is the same sum whether it is shown while typing, checked on
   * submit or done under the lock when posting.
   */
  private async work(tx: Tx, companyId: string, location: StockLocationRow | null, lines: readonly AdjustLineInput[], ids: readonly (string | null)[], policy: AdjustmentPolicy, reasons: readonly StoredReason[]): Promise<AdjustPreview> {
    const productIds = [...new Set(lines.map((l) => l.productId))];
    const facts = productIds.length === 0 ? [] : await tx
      .select({ id: products.id, name: products.name, cost: products.costPrice, kind: products.inventoryKind, tracking: products.tracking, shelf: products.shelfLifeDays, deletedAt: products.deletedAt, baseUnitId: products.baseUnitId, unitName: unitsOfMeasure.name, decimals: unitsOfMeasure.decimals, stock: products.stockQuantity, reserved: products.reservedQuantity })
      .from(products)
      .leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
      .where(inArray(products.id, productIds));
    const byProduct = new Map(facts.map((f) => [f.id, f]));
    const unitIds = [...new Set(lines.flatMap((l) => (l.unitId === null ? [] : [l.unitId])))];
    const others = unitIds.length === 0 ? [] : await tx
      .select({ productId: productUnits.productId, unitId: productUnits.unitId, size: productUnits.qtyPerBase, name: unitsOfMeasure.name, decimals: unitsOfMeasure.decimals })
      .from(productUnits)
      .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
      .where(and(inArray(productUnits.productId, productIds), inArray(productUnits.unitId, unitIds)));
    const balances = location === null || productIds.length === 0 ? [] : [...(await tx.execute<{ product_id: string; on_hand: string; reserved: string }>(sql`
      SELECT product_id, COALESCE(sum(on_hand), 0) AS on_hand, COALESCE(sum(reserved), 0) AS reserved FROM stock_balances
      WHERE location_id = ${location.id}::uuid AND product_id IN (${sql.join(productIds.map((id) => sql`${id}`), sql`, `)}) GROUP BY product_id`))];
    const balance = new Map(balances.map((b) => [b.product_id, { onHand: Number(b.on_hand), reserved: Number(b.reserved) }]));
    const binIds = [...new Set(lines.flatMap((l) => (l.binId === null ? [] : [l.binId])))];
    const bins = binIds.length === 0 ? [] : await tx.select({ id: stockBins.id, code: stockBins.fullCode, locationId: stockBins.locationId }).from(stockBins).where(inArray(stockBins.id, binIds));
    const lotRows = await tx.select({ id: stockLots.id, productId: stockLots.productId, code: stockLots.code }).from(stockLots).where(and(eq(stockLots.companyId, companyId), inArray(stockLots.productId, productIds.length === 0 ? [''] : productIds)));
    const reasonBy = new Map(reasons.map((r) => [r.code, r]));
    const out: AdjustLineResult[] = [];
    const seen = new Set<string>();
    for (const [index, l] of lines.entries()) {
      const f = byProduct.get(l.productId);
      const problems: string[] = [];
      const key = `${l.productId}|${l.binId ?? ''}|${(l.lotCode ?? '').toLowerCase()}`;
      if (seen.has(key)) problems.push('This item is already on another line. Put its changes on one line.');
      seen.add(key);
      const reason = reasonBy.get(l.reasonCode) ?? null;
      if (f?.deletedAt !== null) {
        out.push(this.emptyResult(index, ids[index] ?? null, l, 'An item that is no longer there', ['That item could not be found.'], reason));
        continue;
      }
      if (f.kind !== 'inventory') problems.push(`"${f.name}" is not counted in stock, so it cannot be adjusted.`);
      const other = l.unitId === null || l.unitId === f.baseUnitId ? null : others.find((o) => o.productId === l.productId && o.unitId === l.unitId);
      if (l.unitId !== null && l.unitId !== f.baseUnitId && other === undefined) problems.push(`"${f.name}" is not kept in that unit.`);
      const size = other === null || other === undefined ? 1 : Number(other.size);
      const enteredUnit = other === null || other === undefined ? (f.unitName ?? 'unit') : other.name;
      const enteredDecimals = other === null || other === undefined ? (f.decimals ?? 3) : other.decimals;
      const typed = quantityProblem(l.quantity, enteredDecimals, enteredUnit, `The quantity of "${f.name}"`);
      if (typed !== null) problems.push(typed);
      const base = toBaseQuantity(l.quantity, size);
      const baseFit = quantityProblem(base, f.decimals ?? 3, f.unitName ?? 'unit', `The quantity of "${f.name}"`);
      if (typed === null && baseFit !== null) problems.push(baseFit);
      // What is there now: in the bin and batch named, or at the location, or (before the new ledger) in the item's counters.
      const bin = l.binId === null ? undefined : bins.find((b) => b.id === l.binId);
      if (l.binId !== null && (bin === undefined || bin.locationId !== location?.id)) problems.push('That bin is not at this location.');
      const lot = l.lotCode === null ? undefined : lotRows.find((x) => x.productId === l.productId && x.code.toLowerCase() === (l.lotCode ?? '').toLowerCase());
      let onHand: number;
      let reserved: number;
      if (location === null) {
        onHand = f.stock;
        reserved = f.reserved;
      } else if (l.binId !== null && bin !== undefined) {
        const [row] = await tx
          .select({ n: sql<string>`COALESCE(sum(${stockBinBalances.onHand}), 0)` })
          .from(stockBinBalances)
          .where(and(eq(stockBinBalances.locationId, location.id), eq(stockBinBalances.productId, l.productId), eq(stockBinBalances.binId, l.binId), lot === undefined ? sql`${stockBinBalances.lotId} IS NULL` : eq(stockBinBalances.lotId, lot.id)));
        onHand = Number(row?.n ?? 0);
        reserved = 0;
      } else {
        const b = balance.get(l.productId);
        onHand = b?.onHand ?? 0;
        reserved = b?.reserved ?? 0;
      }
      const delta = lineDelta(l.mode, base, onHand);
      const cost = delta > 0 && l.unitCost !== null && l.unitCost > 0 && policy.gainCostRule !== 'item_cost' ? l.unitCost : Number(f.cost);
      // A batch is kept only where the location uses bins; elsewhere the item's stock is just a number.
      const tracked = f.tracking !== 'none' && location !== null && location.binMode !== 'off';
      problems.push(
        ...lineProblems(
          { mode: l.mode, entered: l.quantity, unitSize: size, unitIsBase: size === 1 && (l.unitId === null || l.unitId === f.baseUnitId), onHand, reserved, reason, note: l.note, unitCost: l.unitCost, trackedWithoutLot: tracked && l.lotCode === null && delta > 0, refusesNegative: !(location?.allowNegative ?? false), name: f.name },
          policy,
        ),
      );
      if (delta < 0 && tracked && l.lotCode !== null && lot === undefined) problems.push(`Batch ${l.lotCode} of "${f.name}" could not be found.`);
      out.push({
        index,
        lineId: ids[index] ?? null,
        productId: l.productId,
        productName: f.name,
        baseUnit: f.unitName ?? 'unit',
        enteredUnit,
        mode: l.mode,
        entered: l.quantity,
        base,
        onHand,
        reserved,
        delta,
        after: round3(onHand + delta),
        unitCost: cost,
        value: changeValue(delta, cost),
        reasonCode: l.reasonCode,
        reasonName: reason?.name ?? '',
        binId: l.binId,
        binCode: bin?.code ?? null,
        lotCode: l.lotCode,
        tracked,
        note: l.note,
        unitId: l.unitId === f.baseUnitId ? null : l.unitId,
        costGiven: l.unitCost,
        lotExpiresOn: l.lotExpiresOn,
        problems,
      });
    }
    const verdict = approvalVerdict(out.map((r) => ({ delta: r.delta, value: r.value, onHand: r.onHand, reason: reasonBy.get(r.reasonCode) ?? null })), policy);
    const problemsAll = out.length === 0 ? ['Add at least one line.'] : [];
    return { binMode: location?.binMode ?? 'off', lines: out, verdict, problems: problemsAll };
  }

  private emptyResult(index: number, lineId: string | null, l: AdjustLineInput, name: string, problems: string[], reason: StoredReason | null): AdjustLineResult {
    return { index, lineId, productId: l.productId, productName: name, baseUnit: '', enteredUnit: '', mode: l.mode, entered: l.quantity, base: l.quantity, onHand: 0, reserved: 0, delta: 0, after: 0, unitCost: 0, value: 0, reasonCode: l.reasonCode, reasonName: reason?.name ?? '', binId: l.binId, binCode: null, lotCode: l.lotCode, tracked: false, note: l.note, unitId: l.unitId, costGiven: l.unitCost, lotExpiresOn: l.lotExpiresOn, problems };
  }

  /** The lines of an input with the document's own reason filled in where a line has none. */
  private withDefaults(input: AdjustInput): AdjustLineInput[] {
    return input.lines.map((l) => ({ ...l, reasonCode: l.reasonCode === '' ? input.reasonCode : l.reasonCode }));
  }

  /** What the lines would do, for the screen to show while they are typed. Saves nothing. */
  async preview(companyId: string, raw: unknown): Promise<AdjustPreview> {
    const input = readAdjustInput(raw);
    return await this.deps.db.transaction(async (tx) => {
      const ledgerOn = await isLedgerModeIn(tx);
      const location = ledgerOn && input.locationId === null ? null : await this.place(tx, companyId, input.locationId, ledgerOn);
      const [policy, reasons] = await Promise.all([this.policy(companyId, tx), this.reasons(companyId, { stopped: true })]);
      return await this.work(tx, companyId, location, this.withDefaults(input), input.lines.map(() => null), policy, reasons);
    });
  }

  // ── The document ────────────────────────────────────────────────────────

  /** Starts a draft or changes one. A draft is kept as typed; it is checked in full when it is submitted. */
  async save(companyId: string, actor: DocActor, raw: unknown): Promise<{ id: string; number: string; version: number }> {
    const input = readAdjustInput(raw);
    return await this.deps.db.transaction(async (tx) => {
      const ledgerOn = await isLedgerModeIn(tx);
      if (ledgerOn) await this.place(tx, companyId, input.locationId, true);
      const lines = this.withDefaults(input);
      let doc: StockDocumentRow;
      if (input.id === null) {
        const [made] = await tx
          .insert(stockDocuments)
          .values({ companyId, number: `NEW-${crypto.randomUUID()}`, kind: 'adjustment', state: 'draft', fromLocationId: ledgerOn ? input.locationId : null, reasonCode: input.reasonCode === '' ? null : input.reasonCode, note: input.note, createdBy: actor.id })
          .returning();
        if (made === undefined) throw new StockError('The adjustment could not be started.', 'NOT_SAVED');
        const number = await nextNumber(this.deps, tx, 'stock_adjustment', companyId, made.id);
        await tx.update(stockDocuments).set({ number }).where(eq(stockDocuments.id, made.id));
        doc = { ...made, number };
        await logStep(this.deps, tx, doc, 'drafted', actor, null, 'draft');
      } else {
        doc = await lockDocument(tx, companyId, input.id, 'adjustment');
        mustBe(doc, ['draft'], 'changed');
        if (input.version !== null && input.version !== doc.version) throw new StockError(`${doc.number} was changed by someone else. Open it again to see their changes.`, 'CHANGED');
        await touch(tx, doc.id, { fromLocationId: ledgerOn ? input.locationId : null, reasonCode: input.reasonCode === '' ? null : input.reasonCode, note: input.note });
        await tx.delete(stockDocumentLines).where(eq(stockDocumentLines.documentId, doc.id));
      }
      const used = await this.productRows(tx, lines.map((l) => l.productId));
      for (const [i, l] of lines.entries()) {
        const f = used.get(l.productId);
        if (f === undefined) throw new StockError(`Line ${String(i + 1)}: that item could not be found.`, 'BAD_LINE');
        const unit = l.unitId === null || l.unitId === f.baseUnitId ? null : await this.unitSize(tx, l.productId, l.unitId);
        if (l.unitId !== null && l.unitId !== f.baseUnitId && unit === null) throw new StockError(`Line ${String(i + 1)}: "${f.name}" is not kept in that unit.`, 'BAD_LINE');
        const base = toBaseQuantity(l.quantity, unit ?? 1);
        await tx.insert(stockDocumentLines).values({
          documentId: doc.id,
          lineNo: i + 1,
          productId: l.productId,
          quantity: l.mode === 'set' ? 0 : base,
          countedQuantity: l.mode === 'set' ? base : null,
          adjustMode: l.mode,
          enteredQuantity: l.quantity,
          enteredUnitId: l.unitId === f.baseUnitId ? null : l.unitId,
          reasonCode: l.reasonCode === '' ? null : l.reasonCode,
          costGiven: l.unitCost === null ? null : String(l.unitCost),
          binId: l.binId,
          lotCode: l.lotCode,
          lotExpiresOn: l.lotExpiresOn,
          note: l.note,
        });
      }
      const [fresh] = await tx.select({ version: stockDocuments.version, number: stockDocuments.number }).from(stockDocuments).where(eq(stockDocuments.id, doc.id)).limit(1);
      return { id: doc.id, number: fresh?.number ?? doc.number, version: fresh?.version ?? 1 };
    });
  }

  private async productRows(tx: Tx, ids: readonly string[]): Promise<Map<string, { name: string; baseUnitId: string | null }>> {
    if (ids.length === 0) return new Map();
    const rows = await tx.select({ id: products.id, name: products.name, baseUnitId: products.baseUnitId }).from(products).where(inArray(products.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, { name: r.name, baseUnitId: r.baseUnitId }]));
  }

  private async unitSize(tx: Tx, productId: string, unitId: string): Promise<number | null> {
    const [row] = await tx.select({ size: productUnits.qtyPerBase }).from(productUnits).where(and(eq(productUnits.productId, productId), eq(productUnits.unitId, unitId))).limit(1);
    return row === undefined ? null : Number(row.size);
  }

  /** The lines of a stored document as inputs again. */
  private asInputs(lines: readonly StockDocumentLineRow[]): AdjustLineInput[] {
    return lines.map((l) => ({
      productId: l.productId,
      mode: isAdjustMode(l.adjustMode) ? l.adjustMode : 'in',
      quantity: l.enteredQuantity ?? (l.adjustMode === 'set' ? (l.countedQuantity ?? 0) : l.quantity),
      unitId: l.enteredUnitId,
      reasonCode: l.reasonCode ?? '',
      note: l.note,
      unitCost: l.costGiven === null ? null : Number(l.costGiven),
      binId: l.binId,
      lotCode: l.lotCode,
      lotExpiresOn: l.lotExpiresOn,
    }));
  }

  /** The document as it would post now, checked in full. */
  private async check(tx: Tx, companyId: string, doc: StockDocumentRow): Promise<{ preview: AdjustPreview; lines: StockDocumentLineRow[]; policy: AdjustmentPolicy; reasons: StoredReason[]; location: StockLocationRow | null }> {
    const ledgerOn = await isLedgerModeIn(tx);
    const location = await this.place(tx, companyId, doc.fromLocationId, ledgerOn);
    const lines = await documentLines(tx, doc.id);
    const [policy, reasons] = await Promise.all([this.policy(companyId, tx), this.reasons(companyId, { stopped: true })]);
    const preview = await this.work(tx, companyId, location, this.asInputs(lines), lines.map((l) => l.id), policy, reasons);
    return { preview, lines, policy, reasons, location };
  }

  private mustBeClean(preview: AdjustPreview, doc: StockDocumentRow): void {
    if (preview.problems.length > 0) throw new StockError(preview.problems[0] ?? 'Add at least one line.', 'NO_LINES');
    const bad = preview.lines.find((l) => l.problems.length > 0);
    if (bad !== undefined) throw new StockError(`${doc.number}: ${bad.problems[0] ?? 'a line cannot go'}`, 'LINE_PROBLEM');
  }

  /** Hands the draft in. It posts at once when nobody else needs to agree (and the company posts as soon as it is ready); otherwise it waits. */
  async submit(companyId: string, actor: DocActor, id: string): Promise<{ state: string; posted: boolean; why: string[] }> {
    return await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'adjustment');
      mustBe(doc, ['draft'], 'handed in');
      const { preview, policy } = await this.check(tx, companyId, doc);
      this.mustBeClean(preview, doc);
      if (preview.verdict.needed) {
        await touch(tx, id, { state: 'requested', requestedBy: actor.id, requestedAt: sql`now()` });
        await logStep(this.deps, tx, doc, 'requested', actor, 'draft', 'requested', { reason: preview.verdict.why.join(' ') });
        return { state: 'requested', posted: false, why: preview.verdict.why };
      }
      await touch(tx, id, { state: 'approved', requestedBy: actor.id, requestedAt: sql`now()` });
      await logStep(this.deps, tx, doc, 'ready', actor, 'draft', 'approved');
      if (policy.postWhenReady) {
        await this.postIn(tx, companyId, actor, id);
        return { state: 'posted', posted: true, why: [] };
      }
      return { state: 'approved', posted: false, why: [] };
    });
  }

  /** A second person agrees. With the company posting as soon as it is ready, this posts too. */
  async approve(companyId: string, actor: DocActor, id: string): Promise<{ state: string; posted: boolean }> {
    return await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'adjustment');
      mustBe(doc, ['requested'], 'approved');
      const policy = await this.policy(companyId, tx);
      if (policy.approverMustDiffer && (doc.createdBy === actor.id || doc.requestedBy === actor.id)) throw new StockError('Someone other than the person who made this adjustment must approve it.', 'SAME_PERSON');
      await touch(tx, id, { state: 'approved', approvedBy: actor.id, approvedAt: sql`now()` });
      await logStep(this.deps, tx, doc, 'approved', actor, 'requested', 'approved');
      if (policy.postWhenReady) {
        await this.postIn(tx, companyId, actor, id);
        return { state: 'posted', posted: true };
      }
      return { state: 'approved', posted: false };
    });
  }

  /** A second person sends it back to the maker, with what to change. */
  async reject(companyId: string, actor: DocActor, id: string, reason: unknown): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'adjustment');
      mustBe(doc, ['requested'], 'sent back');
      const why = cleanReason(reason, 'what has to change');
      await touch(tx, id, { state: 'draft', requestedBy: null, requestedAt: null });
      await logStep(this.deps, tx, doc, 'sent_back', actor, 'requested', 'draft', { reason: why });
    });
  }

  async post(companyId: string, actor: DocActor, id: string): Promise<{ lines: number }> {
    return await this.deps.db.transaction(async (tx) => await this.postIn(tx, companyId, actor, id));
  }

  /** Makes the changes real, once: a ledger movement and a journal line for each line that changes. */
  private async postIn(tx: Tx, companyId: string, actor: DocActor, id: string): Promise<{ lines: number }> {
    const doc = await lockDocument(tx, companyId, id, 'adjustment');
    mustBe(doc, ['approved'], 'posted');
    const { preview, location, reasons } = await this.check(tx, companyId, doc);
    this.mustBeClean(preview, doc);
    // A document that needed a second person must have had one: this is checked again here, whatever state it arrived in.
    if (preview.verdict.needed && doc.approvedBy === null) throw new StockError(`${doc.number} needs a second person to approve it first.`, 'NEEDS_APPROVAL');
    const reasonBy = new Map(reasons.map((r) => [r.code, r]));
    const storedLines = await documentLines(tx, id);
    const order = [...preview.lines].sort((a, b) => [a.productId.localeCompare(b.productId), (a.binId ?? '').localeCompare(b.binId ?? ''), (a.lotCode ?? '').localeCompare(b.lotCode ?? '')].find((c) => c !== 0) ?? 0);
    let moved = 0;
    for (const r of order) {
      const line = storedLines[r.index];
      if (line === undefined) continue;
      const reason = reasonBy.get(r.reasonCode);
      const writeOff = r.delta < 0 && reason?.asWriteOff === true;
      if (r.delta !== 0) {
        const note = `${doc.number}: ${r.reasonName}${r.note === '' ? '' : `. ${r.note}`}`.slice(0, 250);
        if (location === null) {
          const { applyStockDelta } = await import('@/server/domains/inventory/service');
          await applyStockDelta(tx, { productId: r.productId, delta: r.delta, changeType: writeOff ? 'damage_writeoff' : 'manual_adjustment', referenceId: doc.number, actor: actor.id, note });
        } else {
          let where: { bins?: { binId: string; lotId: string | null; quantity: number }[]; lot?: { code: string; expiresOn: string | null } } = {};
          if (r.binId !== null || r.lotCode !== null) {
            const lotRow = r.lotCode === null ? undefined : (await tx.select({ id: stockLots.id }).from(stockLots).where(and(eq(stockLots.productId, r.productId), sql`lower(${stockLots.code}) = ${r.lotCode.toLowerCase()}`)).limit(1))[0];
            where = {
              ...(r.binId === null ? {} : { bins: [{ binId: r.binId, lotId: r.delta < 0 ? (lotRow?.id ?? null) : null, quantity: Math.abs(r.delta) }] }),
              ...(r.delta > 0 && r.lotCode !== null ? { lot: { code: r.lotCode, expiresOn: line.lotExpiresOn } } : {}),
              ...(r.delta < 0 && r.binId === null && lotRow !== undefined ? { fromLot: r.lotCode ?? undefined } : {}),
            };
          }
          await this.deps.ledger.post(tx, {
            ...(where as object),
            companyId,
            productId: r.productId,
            locationId: location.id,
            type: writeOff ? 'write_off' : 'adjustment',
            quantity: r.delta,
            unitCost: r.unitCost,
            documentType: 'stock_adjustment',
            documentId: doc.id,
            documentLineId: `${line.id}:adj`,
            reasonCode: r.reasonCode,
            actor: { type: 'user', id: actor.id },
            note,
          });
          await journalChange(tx, { productId: r.productId, delta: r.delta, changeType: writeOff ? 'damage_writeoff' : 'manual_adjustment', referenceId: doc.number, actor: actor.id, note });
        }
        moved += 1;
      }
      await tx.update(stockDocumentLines).set({ varianceQuantity: r.delta, unitCost: String(r.unitCost), expectedQuantity: r.onHand, quantity: Math.abs(r.delta) }).where(eq(stockDocumentLines.id, line.id));
    }
    await touch(tx, id, { state: 'posted', postedBy: actor.id, postedAt: sql`now()` });
    await logStep(this.deps, tx, doc, 'posted', actor, 'approved', 'posted', { outcome: { lines: preview.lines.length, moved, gains: preview.verdict.gainValue, losses: preview.verdict.lossValue } });
    return { lines: moved };
  }

  async cancel(companyId: string, actor: DocActor, id: string, reason: unknown): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      const doc = await lockDocument(tx, companyId, id, 'adjustment');
      mustBe(doc, ['draft', 'requested', 'approved'], 'cancelled');
      const why = cleanReason(reason, 'the adjustment is being cancelled');
      await touch(tx, id, { state: 'cancelled', cancelledBy: actor.id, cancelledAt: sql`now()`, cancelReason: why });
      await logStep(this.deps, tx, doc, 'cancelled', actor, doc.state, 'cancelled', { reason: why });
    });
  }

  /** A stored document: what it is, and its lines as they would post now (or as they posted). */
  async get(companyId: string, id: string): Promise<{ document: StockDocumentRow; preview: AdjustPreview; policy: AdjustmentPolicy; reasons: StoredReason[]; ledgerOn: boolean }> {
    return await this.deps.db.transaction(async (tx) => {
      const [doc] = await tx.select().from(stockDocuments).where(and(eq(stockDocuments.id, id), eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'adjustment'))).limit(1);
      if (doc === undefined) throw new StockError('That adjustment could not be found.', 'NOT_FOUND');
      const ledgerOn = await isLedgerModeIn(tx);
      const policy = await this.policy(companyId, tx);
      const reasons = await this.reasons(companyId, { stopped: true });
      const lines = await documentLines(tx, id);
      if (doc.state === 'posted' || doc.state === 'cancelled') {
        const names = await this.productRows(tx, lines.map((l) => l.productId));
        const results: AdjustLineResult[] = lines.map((l, index) => {
          const delta = doc.state === 'posted' ? (l.varianceQuantity ?? 0) : 0;
          const cost = Number(l.unitCost);
          const r = reasons.find((x) => x.code === l.reasonCode);
          return { index, lineId: l.id, productId: l.productId, productName: names.get(l.productId)?.name ?? l.productId, baseUnit: '', enteredUnit: '', mode: isAdjustMode(l.adjustMode) ? l.adjustMode : 'in', entered: l.enteredQuantity ?? l.quantity, base: l.quantity, onHand: l.expectedQuantity ?? 0, reserved: 0, delta, after: round3((l.expectedQuantity ?? 0) + delta), unitCost: cost, value: changeValue(delta, cost), reasonCode: l.reasonCode ?? '', reasonName: r?.name ?? (l.reasonCode ?? ''), binId: l.binId, binCode: null, lotCode: l.lotCode, tracked: l.lotCode !== null, note: l.note, unitId: l.enteredUnitId, costGiven: l.costGiven === null ? null : Number(l.costGiven), lotExpiresOn: l.lotExpiresOn, problems: [] };
        });
        const verdict = approvalVerdict(results.map((r) => ({ delta: r.delta, value: r.value, onHand: r.onHand, reason: reasons.find((x) => x.code === r.reasonCode) ?? null })), policy);
        return { document: doc, preview: { binMode: 'off', lines: results, verdict, problems: [] }, policy, reasons, ledgerOn };
      }
      const location = ledgerOn && doc.fromLocationId === null ? null : await this.place(tx, companyId, doc.fromLocationId, ledgerOn).catch(() => null);
      const preview = await this.work(tx, companyId, location, this.asInputs(lines), lines.map((l) => l.id), policy, reasons);
      return { document: doc, preview, policy, reasons, ledgerOn };
    });
  }
}

export { ADJUST_MODES };
