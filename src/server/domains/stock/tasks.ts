import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import {
  products,
  stockBinBalances,
  stockBins,
  stockLocations,
  stockTaskLists,
  stockTasks,
  type StockLocationRow,
} from '@/server/db/drizzle/schema';
import { DEFAULT_PUTAWAY_RULES, type PutawayRule } from '@/lib/bins-putaway';
import { TASK_KIND_WORDS, canCancel, listOutcome, nextStateAfterAssign, type TaskKind, type TaskListState } from '@/lib/bins-tasks';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { NumberSeriesService } from '@/server/kernel/numbering/service';
import { BinLedger } from './bin-ledger';
import { StockError } from './errors';
import type { Queryable } from './ledger';
import { putawayRulesFor, suggestPutawayIn } from './putaway';
import type { CountService } from './counts';
import { baseUnitCodes } from '@/server/domains/units/product-units';

const SERIES: Record<TaskKind, 'stock_put_away_list' | 'stock_pick_list' | 'stock_replenish_list' | 'stock_move_list' | 'stock_count_list'> = {
  put_away: 'stock_put_away_list',
  pick: 'stock_pick_list',
  replenish: 'stock_replenish_list',
  move: 'stock_move_list',
  count: 'stock_count_list',
};

type Tx = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
/** The part of the list query that narrows by state: the three that are not finished, or one named state. */
const stateFilter = (state: string | undefined): ReturnType<typeof sql> => {
  if (state === 'active') return sql`AND l.state IN ('open','assigned','in_progress')`;
  return state === undefined || state === '' ? sql`` : sql`AND l.state = ${state}`;
};
const ZERO = '00000000-0000-0000-0000-000000000000';
/** The reason kept on the bin ledger for a move made by each kind of list. */
const MOVE_REASON: Readonly<Record<string, string>> = { put_away: 'put_away', replenish: 'replenish', move: 'bin_move' };
const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
const round = (n: number): number => Math.round(n * SCALE) / SCALE;
const MAX_LINES = 500;

export interface ListContext {
  customerId?: string | null;
  deliveryOn?: string | null;
  channel?: string | null;
}

export interface TaskView {
  id: string;
  sequence: number;
  productId: string;
  productName: string;
  sku: string;
  lotId: string | null;
  lotCode: string | null;
  expiresOn: string | null;
  fromBinId: string | null;
  fromBinCode: string | null;
  /** The short code printed on the bin's label, which a scan reads. */
  fromBinLabel: string | null;
  toBinId: string | null;
  toBinCode: string | null;
  toBinLabel: string | null;
  quantity: number;
  quantityDone: number;
  /** The unit of measure the quantities are in, for its own column. */
  unit: string;
  state: string;
  trace: string;
  shortReason: string | null;
  doneToBinCode: string | null;
  overrideReason: string | null;
  doneBy: string | null;
  doneAt: string | null;
}

export interface ListView {
  id: string;
  number: string;
  kind: TaskKind;
  kindWords: string;
  state: TaskListState;
  locationId: string;
  locationCode: string;
  sourceType: string | null;
  sourceId: string | null;
  assigneeUserId: string | null;
  assigneeName: string | null;
  priority: number;
  note: string;
  createdAt: string;
  assignedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  cancelledReason: string | null;
  version: number;
  open: number;
  total: number;
  tasks: TaskView[];
}

export interface ConfirmInput {
  taskId: string;
  /** How much was done. Left out, all of it. */
  quantity?: unknown;
  /** Where it was really put, when it is not where it was suggested. */
  toBinId?: unknown;
  overrideReason?: unknown;
  /** Why less was found or moved than the job asked. */
  shortReason?: unknown;
  /** The phone's clock, kept beside the server's time and never used to order anything. */
  deviceTime?: unknown;
  /** From the phone, so sending the same confirmation twice changes nothing. */
  clientKey?: unknown;
}

export const OVERRIDE_REASONS = ['bin_full', 'bin_blocked', 'closer', 'wrong_class', 'other'] as const;
export const SHORT_REASONS = ['not_found', 'damaged', 'expired', 'other'] as const;

const isOneOf = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);

interface PickLine {
  productId: string;
  quantity: number;
  /** What the order or delivery calls the line, so the stock issued later finds its picks. */
  lineId?: string;
  /** The batch the line asks for, by its number: the pick takes from that batch only. */
  lot?: string;
}

/**
 * The warehouse job lists: put-away from the receiving bin, picks that hold stock for an order or a delivery, moves and refills.
 * Allocation is done on the server before a list goes out; the phone only confirms. A confirmation sent twice changes nothing, and
 * a short pick records the shortfall, asks for a count of the bin and looks for the rest in other bins in the same step.
 * Design: docs/architecture/bins-and-putaway.md §4.10, §10, §11.
 */
export class StockTaskService {
  private readonly bins = new BinLedger();

  /** Told after a pick is confirmed, so a pick face that has run low is refilled at once. Set when the services are put together. */
  afterPick: ((companyId: string, locationId: string, productId: string, actor: string) => Promise<void>) | null = null;

  constructor(
    private readonly db: DrizzleDb,
    private readonly numbering: NumberSeriesService,
    private readonly decisionLog: DecisionLog,
    private readonly counts: CountService,
  ) {}

  // ── Making lists ───────────────────────────────────────────────────────────────────────────────────────────────

  private async location(tx: Queryable, companyId: string, id: string): Promise<StockLocationRow> {
    const [loc] = await tx
      .select()
      .from(stockLocations)
      .where(and(eq(stockLocations.id, id), eq(stockLocations.companyId, companyId)))
      .for('update')
      .limit(1);
    if (loc === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
    if (loc.binMode === 'off') throw new StockError(`${loc.name} does not use bins.`, 'BINS_OFF');
    return loc;
  }

  private async newList(
    tx: Tx,
    input: { companyId: string; locationId: string; kind: TaskKind; sourceType?: string; sourceId?: string; priority?: number; note?: string; context?: ListContext; actor: string },
  ): Promise<{ id: string; number: string }> {
    const id = crypto.randomUUID();
    const { number } = await this.numbering.assign(SERIES[input.kind], { companyId: input.companyId, date: businessDate(), document: { kind: SERIES[input.kind], id } }, tx);
    await tx.insert(stockTaskLists).values({
      id,
      companyId: input.companyId,
      locationId: input.locationId,
      number,
      kind: input.kind,
      sourceType: input.sourceType ?? null,
      sourceId: input.sourceId ?? null,
      priority: input.priority ?? 0,
      note: (input.note ?? '').slice(0, 300),
      context: (input.context ?? {}) as Record<string, unknown>,
      createdBy: input.actor,
    });
    return { id, number };
  }

  private async log(tx: Queryable, companyId: string, listId: string, action: string, actor: string, outcome: Record<string, unknown> = {}, reason?: string): Promise<void> {
    await this.decisionLog.record(
      { companyId, subject: { type: 'stock_task_list', id: listId }, action: `stock.tasks.${action}`, actor: { type: 'user', id: actor }, ...(reason === undefined ? {} : { reason: { text: reason } }), outcome },
      tx,
    );
  }

  /**
   * A put-away list for stock waiting in a receiving bin (or the unassigned bin): each piece is sent to the bin the rules choose,
   * split over several bins when one cannot take it all. Stock that already has an open job is left alone, so asking twice makes
   * no second list. What no rule finds a place for is listed with a note, to be placed by hand.
   */
  async createPutAwayList(companyId: string, locationId: string, actor: string, options: { productIds?: readonly string[] } = {}): Promise<{ id: string; number: string; tasks: number } | null> {
    return await this.db.transaction(async (tx) => {
      const loc = await this.location(tx, companyId, locationId);
      const waiting = [
        ...(await tx.execute<{ bin_id: string; product_id: string; lot_id: string | null; free: string; covered: string; seq: number | null; code: string }>(sql`
          SELECT bb.bin_id, bb.product_id, bb.lot_id::text AS lot_id, (bb.on_hand - bb.allocated)::text AS free, b.pick_sequence AS seq, b.full_code AS code,
                 coalesce((SELECT sum(t.quantity - t.quantity_done) FROM stock_tasks t JOIN stock_task_lists l ON l.id = t.list_id
                            WHERE l.kind = 'put_away' AND t.state = 'open' AND t.from_bin_id = bb.bin_id AND t.product_id = bb.product_id
                              AND coalesce(t.lot_id, ${ZERO}::uuid) = coalesce(bb.lot_id, ${ZERO}::uuid)), 0)::text AS covered
            FROM stock_bin_balances bb
            JOIN stock_bins b ON b.id = bb.bin_id
            JOIN stock_bin_types bt ON bt.id = b.bin_type_id
           WHERE bb.location_id = ${locationId}::uuid AND bb.on_hand > 0 AND bb.company_id = ${companyId}::uuid AND (b.is_system OR bt.role = 'receiving')
           ORDER BY b.full_code, bb.product_id LIMIT ${MAX_LINES}`)),
      ].filter((r) => (options.productIds === undefined || options.productIds.includes(r.product_id)) && milli(Number(r.free)) - milli(Number(r.covered)) > 0);
      if (waiting.length === 0) return null;

      const configured = await putawayRulesFor(tx, companyId, locationId);
      const rules: PutawayRule[] = configured.length > 0 ? configured : DEFAULT_PUTAWAY_RULES.map((r, i) => ({ ...r, id: `default-${String(i + 1)}` }));
      interface Job { fromBinId: string; productId: string; lotId: string | null; toBinId: string | null; quantity: number; trace: string; seq: number }
      const jobs: Job[] = [];
      for (const w of waiting) {
        const quantity = round((milli(Number(w.free)) - milli(Number(w.covered))) / SCALE);
        const suggestion = await suggestPutawayIn(tx, { companyId, locationId, productId: w.product_id, lotId: w.lot_id, quantity, documentKind: 'purchase_receipt' }, rules);
        for (const part of suggestion.parts) {
          if (part.binId === w.bin_id) continue;
          jobs.push({ fromBinId: w.bin_id, productId: w.product_id, lotId: w.lot_id, toBinId: part.binId, quantity: part.quantity, trace: part.why, seq: 0 });
        }
        if (suggestion.unplaced > 0) {
          jobs.push({ fromBinId: w.bin_id, productId: w.product_id, lotId: w.lot_id, toBinId: null, quantity: suggestion.unplaced, trace: 'No place was found by the rules. Choose a bin when you put it away.', seq: 0 });
        }
      }
      if (jobs.length === 0) return null;
      // Walking order: by where each piece is going, the pieces with no place last.
      const targets = await tx
        .select({ id: stockBins.id, seq: stockBins.pickSequence, code: stockBins.fullCode })
        .from(stockBins)
        .where(inArray(stockBins.id, [...new Set(jobs.flatMap((j) => (j.toBinId === null ? [] : [j.toBinId])))].concat(['00000000-0000-0000-0000-000000000000'])));
      const order = new Map(targets.map((t) => [t.id, t]));
      const walkOf = (binId: string | null): { seq: number; code: string } | null => {
        const t = binId === null ? undefined : order.get(binId);
        return t === undefined ? null : { seq: t.seq ?? Number.MAX_SAFE_INTEGER, code: t.code };
      };
      jobs.sort((a, b) => {
        const x = walkOf(a.toBinId);
        const y = walkOf(b.toBinId);
        if (x === null || y === null) {
          if (x === null && y === null) return 0;
          return x === null ? 1 : -1;
        }
        return x.seq === y.seq ? x.code.localeCompare(y.code) : x.seq - y.seq;
      });
      const list = await this.newList(tx, { companyId, locationId, kind: 'put_away', actor, note: `Put away what is waiting in ${loc.code}` });
      await tx.insert(stockTasks).values(jobs.map((j, i) => ({ companyId, listId: list.id, sequence: i + 1, productId: j.productId, lotId: j.lotId, fromBinId: j.fromBinId, toBinId: j.toBinId, quantity: j.quantity, trace: j.trace })));
      await this.log(tx, companyId, list.id, 'put_away_made', actor, { tasks: jobs.length, location: loc.code });
      return { ...list, tasks: jobs.length };
    });
  }

  /** A list of moves from one bin to another (a tidy-up, a move to the front of the shop), in the order given. */
  async createMoveList(companyId: string, locationId: string, actor: string, moves: readonly { productId: string; lotId?: string | null; fromBinId: string; toBinId: string; quantity: number; trace?: string }[], note = '', kind: 'move' | 'replenish' = 'move'): Promise<{ id: string; number: string; tasks: number }> {
    if (moves.length === 0 || moves.length > MAX_LINES) throw new StockError(`A move list has from 1 to ${String(MAX_LINES)} lines.`, 'BAD_INPUT');
    return await this.db.transaction(async (tx) => {
      await this.location(tx, companyId, locationId);
      const ids = [...new Set(moves.flatMap((m) => [m.fromBinId, m.toBinId]))];
      const found = await tx.select({ id: stockBins.id }).from(stockBins).where(and(eq(stockBins.companyId, companyId), eq(stockBins.locationId, locationId), inArray(stockBins.id, ids)));
      if (found.length !== ids.length) throw new StockError('A bin could not be found in this location.', 'NOT_FOUND');
      for (const m of moves) if (!(m.quantity > 0) || milli(m.quantity) !== Math.round(m.quantity * SCALE)) throw new StockError('Each move needs a quantity above zero, to at most three decimals.', 'BAD_QUANTITY');
      const list = await this.newList(tx, { companyId, locationId, kind, actor, note });
      await tx.insert(stockTasks).values(moves.map((m, i) => ({ companyId, listId: list.id, sequence: i + 1, productId: m.productId, lotId: m.lotId ?? null, fromBinId: m.fromBinId, toBinId: m.toBinId, quantity: m.quantity, trace: m.trace ?? 'Moved by a list' })));
      await this.log(tx, companyId, list.id, kind === 'replenish' ? 'replenish_made' : 'move_made', actor, { tasks: moves.length });
      return { ...list, tasks: moves.length };
    });
  }

  async createPickList(
    companyId: string,
    locationId: string,
    actor: string,
    source: { type: string; id: string },
    lines: readonly PickLine[],
    context: ListContext = {},
  ): Promise<{ id: string; number: string; tasks: number; short: { productId: string; quantity: number; forShelfLife: number }[]; existing: boolean }> {
    const made = await this.makePickList(companyId, locationId, actor, source, lines, context);
    // Stock held for a pick lowers what the face has to sell, so a face that has run low is refilled now.
    if (!made.existing && this.afterPick !== null) {
      for (const productId of new Set(lines.map((l) => l.productId))) {
        try {
          await this.afterPick(companyId, locationId, productId, actor);
        } catch (error) {
          console.warn('[tasks] the refill check after a pick list failed', error instanceof Error ? error.message : error);
        }
      }
    }
    return made;
  }

  /**
   * A pick list for an order, a delivery or a transfer: each line is covered from the bins by the removal rule (and the buyer's
   * shortest shelf life), the stock is held for it so no one else is sent for the same cartons, and the jobs are put in walking
   * order. A list made again for the same source gives back the one that is open. Lines the bins cannot cover come back as `short`.
   */
  private async makePickList(
    companyId: string,
    locationId: string,
    actor: string,
    source: { type: string; id: string },
    lines: readonly PickLine[],
    context: ListContext = {},
  ): Promise<{ id: string; number: string; tasks: number; short: { productId: string; quantity: number; forShelfLife: number }[]; existing: boolean }> {
    if (lines.length === 0 || lines.length > MAX_LINES) throw new StockError(`A pick list has from 1 to ${String(MAX_LINES)} lines.`, 'BAD_INPUT');
    for (const l of lines) if (!(l.quantity > 0) || milli(l.quantity) !== Math.round(l.quantity * SCALE)) throw new StockError('Each line needs a quantity above zero, to at most three decimals.', 'BAD_QUANTITY');
    return await this.db.transaction(async (tx) => {
      const loc = await this.location(tx, companyId, locationId);
      const [open] = await tx
        .select({ id: stockTaskLists.id, number: stockTaskLists.number })
        .from(stockTaskLists)
        .where(and(eq(stockTaskLists.companyId, companyId), eq(stockTaskLists.kind, 'pick'), eq(stockTaskLists.sourceType, source.type), eq(stockTaskLists.sourceId, source.id), inArray(stockTaskLists.state, ['open', 'assigned', 'in_progress'])))
        .limit(1);
      if (open !== undefined) {
        const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(stockTasks).where(eq(stockTasks.listId, open.id));
        return { ...open, tasks: n?.n ?? 0, short: [], existing: true };
      }
      // Products in a fixed order, so two lists made at once lock their bin rows the same way.
      const sorted = [...lines].sort((a, b) => a.productId.localeCompare(b.productId));
      const facts = await tx.select({ id: products.id, tracking: products.tracking, shelfLifeDays: products.shelfLifeDays, categoryId: products.categoryId, kind: products.inventoryKind }).from(products).where(inArray(products.id, sorted.map((l) => l.productId)));
      const factOf = new Map(facts.map((f) => [f.id, f]));
      interface Held { productId: string; lotId: string | null; binId: string; quantity: number; why: string; lineId: string | null }
      const held: Held[] = [];
      const short: { productId: string; quantity: number; forShelfLife: number }[] = [];
      for (const line of sorted) {
        const f = factOf.get(line.productId);
        if (f?.kind !== 'inventory') throw new StockError('A product on the list could not be found, or is not held in stock.', 'NO_PRODUCT');
        const got = await this.bins.allocate(tx, loc, { companyId, productId: line.productId, quantity: line.quantity, ...(line.lot === undefined ? {} : { fromLot: line.lot }), removal: { channel: context.channel ?? null, customerId: context.customerId ?? null, deliveryOn: context.deliveryOn ?? null } }, { tracking: f.tracking, shelfLifeDays: f.shelfLifeDays, categoryId: f.categoryId });
        for (const t of got.takes) held.push({ productId: line.productId, lotId: t.lotId, binId: t.binId, quantity: t.quantity, why: t.why, lineId: line.lineId ?? null });
        if (got.short > 0) short.push({ productId: line.productId, quantity: got.short, forShelfLife: got.shortForShelfLife });
      }
      if (held.length === 0) throw new StockError('Nothing could be held for this list: the bins have none of it that can be sold.', 'INSUFFICIENT');
      const bins = await tx.select({ id: stockBins.id, seq: stockBins.pickSequence, code: stockBins.fullCode }).from(stockBins).where(inArray(stockBins.id, [...new Set(held.map((h) => h.binId))]));
      const walk = new Map(bins.map((b) => [b.id, b]));
      held.sort((a, b) => {
        const x = walk.get(a.binId);
        const y = walk.get(b.binId);
        const sx = x?.seq ?? Number.MAX_SAFE_INTEGER;
        const sy = y?.seq ?? Number.MAX_SAFE_INTEGER;
        if (sx !== sy) return sx - sy;
        const byCode = (x?.code ?? '').localeCompare(y?.code ?? '');
        return byCode === 0 ? a.productId.localeCompare(b.productId) : byCode;
      });
      const list = await this.newList(tx, { companyId, locationId, kind: 'pick', sourceType: source.type, sourceId: source.id, actor, context, note: `Pick for ${source.type} ${source.id}` });
      await tx.insert(stockTasks).values(held.map((h, i) => ({ companyId, listId: list.id, sequence: i + 1, productId: h.productId, lotId: h.lotId, fromBinId: h.binId, toBinId: null, quantity: h.quantity, trace: h.why, sourceLineId: h.lineId })));
      await this.log(tx, companyId, list.id, 'pick_made', actor, { tasks: held.length, short: short.length, source });
      return { ...list, tasks: held.length, short, existing: false };
    });
  }

  // ── Doing the work ────────────────────────────────────────────────────────────────────────────────────────────

  private async lockTask(tx: Queryable, companyId: string, taskId: string) {
    const [t] = await tx
      .select({ t: stockTasks, l: stockTaskLists })
      .from(stockTasks)
      .innerJoin(stockTaskLists, eq(stockTaskLists.id, stockTasks.listId))
      .where(and(eq(stockTasks.id, taskId), eq(stockTasks.companyId, companyId)))
      .for('update')
      .limit(1);
    if (t === undefined) throw new StockError('That job could not be found.', 'NOT_FOUND');
    return t;
  }

  /**
   * Confirms one job. Idempotent by `clientKey`: a phone that sends it twice (a lost answer, a replay from its outbox) gets the first
   * result back. A put-away or move changes the bins at once; a pick records what was picked and keeps it held until the goods leave
   * with the order. A job somebody else already did is refused, with who and when.
   */
  async confirm(companyId: string, actor: string, input: ConfirmInput): Promise<{ replay: boolean; state: string; listState: TaskListState; followUp: { countId: string | null; moreJobs: number; stillShort: number } }> {
    const clientKey = typeof input.clientKey === 'string' && input.clientKey.trim() !== '' ? input.clientKey.trim().slice(0, 100) : null;
    const deviceTime = typeof input.deviceTime === 'string' && !Number.isNaN(Date.parse(input.deviceTime)) ? new Date(input.deviceTime) : null;
    const countFor: { value: { locationId: string; binId: string } | null } = { value: null };
    const pickedFor: { value: { locationId: string; productId: string } | null } = { value: null };
    const result = await this.db.transaction(async (tx) => {
      const row = await this.lockTask(tx, companyId, input.taskId);
      const task = row.t;
      const list = row.l;
      if (clientKey !== null) {
        const [seen] = await tx.select({ id: stockTasks.id, state: stockTasks.state, listState: stockTaskLists.state }).from(stockTasks).innerJoin(stockTaskLists, eq(stockTaskLists.id, stockTasks.listId)).where(and(eq(stockTasks.companyId, companyId), eq(stockTasks.clientKey, clientKey))).limit(1);
        if (seen !== undefined) {
          if (seen.id !== task.id) throw new StockError('That confirmation was already used for another job.', 'KEY_USED');
          return { replay: true, state: seen.state, listState: seen.listState as TaskListState, followUp: { countId: null as string | null, moreJobs: 0, stillShort: 0 } };
        }
      }
      if (list.state === 'cancelled') throw new StockError(`${list.number} was cancelled${list.cancelledReason === null ? '' : `: ${list.cancelledReason}`}.`, 'LIST_CANCELLED');
      if (task.state !== 'open') {
        const who = task.doneBy === null ? '' : ` by ${task.doneBy}`;
        throw new StockError(`That job was already ${task.state === 'done' ? 'done' : 'closed'}${who}.`, 'ALREADY_DONE');
      }
      const wanted = input.quantity === undefined || input.quantity === null || input.quantity === '' ? task.quantity : Number(input.quantity);
      if (!Number.isFinite(wanted) || wanted <= 0 || milli(wanted) !== Math.round(wanted * SCALE) || milli(wanted) > milli(task.quantity)) {
        throw new StockError(`Enter a quantity above zero and no more than ${String(task.quantity)}.`, 'BAD_QUANTITY');
      }
      const done = round(wanted);
      const less = milli(done) < milli(task.quantity);
      const shortReason = typeof input.shortReason === 'string' ? input.shortReason.trim() : '';
      if (less && !isOneOf(SHORT_REASONS, shortReason)) throw new StockError('Say why less was found: not found, damaged, expired or other.', 'REASON_NEEDED');

      let state: 'done' | 'short' = less ? 'short' : 'done';
      let doneToBinId: string | null = null;
      let overrideReason: string | null = null;
      const followUp = { countId: null as string | null, moreJobs: 0, stillShort: 0 };

      if (list.kind === 'pick') {
        pickedFor.value = { locationId: list.locationId, productId: task.productId };
        // A pick moves nothing: the goods stay in the bin, held, until the order's stock is issued from exactly these bins.
        if (less) {
          const shortfall = round(task.quantity - done);
          if (task.fromBinId !== null) await this.bins.release(tx, { locationId: list.locationId, productId: task.productId, binId: task.fromBinId, lotId: task.lotId, quantity: shortfall });
          const loc = await this.location(tx, companyId, list.locationId);
          const [f] = await tx.select({ tracking: products.tracking, shelfLifeDays: products.shelfLifeDays, categoryId: products.categoryId }).from(products).where(eq(products.id, task.productId)).limit(1);
          const ctx = list.context as ListContext;
          const more = f === undefined ? null : await this.bins.allocate(tx, loc, { companyId, productId: task.productId, quantity: shortfall, excludeBinIds: task.fromBinId === null ? [] : [task.fromBinId], removal: { channel: ctx.channel ?? null, customerId: ctx.customerId ?? null, deliveryOn: ctx.deliveryOn ?? null } }, { tracking: f.tracking, shelfLifeDays: f.shelfLifeDays, categoryId: f.categoryId });
          if (more !== null && more.takes.length > 0) {
            const [last] = await tx.select({ n: sql<number>`coalesce(max(${stockTasks.sequence}), 0)::int` }).from(stockTasks).where(eq(stockTasks.listId, list.id));
            await tx.insert(stockTasks).values(more.takes.map((t, i) => ({ companyId, listId: list.id, sequence: (last?.n ?? 0) + i + 1, productId: task.productId, lotId: t.lotId, fromBinId: t.binId, toBinId: null, quantity: t.quantity, trace: `Found in place of a short pick at the first bin: ${t.why}`, sourceLineId: task.sourceLineId })));
            followUp.moreJobs = more.takes.length;
          }
          followUp.stillShort = more === null ? shortfall : more.short;
          if (task.fromBinId !== null && shortReason !== 'expired') countFor.value = { locationId: list.locationId, binId: task.fromBinId };
        }
      } else {
        // Put-away, move and refill change the bins now.
        const toBinId = typeof input.toBinId === 'string' && input.toBinId !== '' ? input.toBinId : task.toBinId;
        if (toBinId === null) throw new StockError('Choose the bin it was put in.', 'BIN_NEEDED');
        if (task.fromBinId === null) throw new StockError('This job has no bin to take the goods from.', 'BAD_JOB');
        if (task.toBinId !== null && toBinId !== task.toBinId) {
          const reason = typeof input.overrideReason === 'string' ? input.overrideReason.trim() : '';
          if (!isOneOf(OVERRIDE_REASONS, reason)) throw new StockError('Say why it went to a different bin: bin full, bin blocked, closer, wrong class or other.', 'REASON_NEEDED');
          overrideReason = reason;
        }
        await this.bins.move(tx, {
          companyId,
          locationId: list.locationId,
          productId: task.productId,
          fromBinId: task.fromBinId,
          toBinId,
          quantity: done,
          lotId: task.lotId,
          actor: { type: 'user', id: actor },
          reasonCode: MOVE_REASON[list.kind] ?? 'bin_move',
          note: list.number,
        });
        doneToBinId = toBinId;
      }

      await tx
        .update(stockTasks)
        .set({
          state,
          quantityDone: done,
          doneBy: actor,
          doneAt: sql`now()`,
          doneToBinId,
          overrideReason,
          shortReason: less ? shortReason : null,
          deviceTime,
          clientKey,
        })
        .where(eq(stockTasks.id, task.id));

      const listState = await this.settle(tx, companyId, list.id, actor);
      await this.decisionLog.record(
        { companyId, subject: { type: 'stock_task_list', id: list.id }, action: `stock.tasks.${state === 'done' ? 'confirmed' : 'short'}`, actor: { type: 'user', id: actor }, outcome: { task: task.id, quantity: done, of: task.quantity, to: doneToBinId, override: overrideReason, reason: less ? shortReason : null } },
        tx,
      );
      state = state === 'short' || less ? 'short' : 'done';
      return { replay: false, state, listState, followUp };
    });
    if (!result.replay && this.afterPick !== null && pickedFor.value !== null) {
      try {
        await this.afterPick(companyId, pickedFor.value.locationId, pickedFor.value.productId, actor);
      } catch (error) {
        console.warn('[tasks] the refill check after a pick failed', error instanceof Error ? error.message : error);
      }
    }
    // A short pick asks for a count of that bin. It is a separate step: the count has its own transaction and approval.
    if (countFor.value !== null && !result.replay) {
      try {
        const made = await this.counts.open(companyId, { id: actor }, { locationId: countFor.value.locationId, mode: 'bin', scopeBinId: countFor.value.binId, blind: true, note: 'Opened because a pick found less than the system said' });
        result.followUp.countId = made.id;
      } catch (error) {
        // A count is already open there, or the bin has nothing to count; the pick itself stands.
        result.followUp.countId = null;
        console.warn('[tasks] the count after a short pick was not opened', error instanceof Error ? error.message : error);
      }
    }
    return result;
  }

  /** The state a list is in now, from its jobs. A list is done when no job is open; partly done when any was short or skipped. */
  private async settle(tx: Queryable, companyId: string, listId: string, actor: string): Promise<TaskListState> {
    const rows = await tx.select({ state: stockTasks.state, n: sql<number>`count(*)::int` }).from(stockTasks).where(eq(stockTasks.listId, listId)).groupBy(stockTasks.state);
    const count = (s: string): number => rows.find((r) => r.state === s)?.n ?? 0;
    const outcome = listOutcome({ open: count('open'), done: count('done'), short: count('short'), skipped: count('skipped'), cancelled: count('cancelled') });
    const [cur] = await tx.select({ state: stockTaskLists.state, startedAt: stockTaskLists.startedAt }).from(stockTaskLists).where(eq(stockTaskLists.id, listId)).limit(1);
    const next = outcome ?? 'in_progress';
    if (cur?.state !== next) {
      await tx
        .update(stockTaskLists)
        .set({ state: next, ...(cur?.startedAt === null ? { startedAt: sql`now()` } : {}), ...(outcome === null ? {} : { finishedAt: sql`now()` }), version: sql`${stockTaskLists.version} + 1`, updatedAt: sql`now()` })
        .where(eq(stockTaskLists.id, listId));
      if (outcome !== null) await this.log(tx, companyId, listId, 'finished', actor, { state: outcome });
    }
    return next;
  }

  /** Sets a job aside (the goods cannot be reached today) so the list can finish; the stock held for it is let go. */
  async skip(companyId: string, actor: string, taskId: string, reason: unknown): Promise<void> {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    if (why === '') throw new StockError('Say why the job is being set aside.', 'REASON_NEEDED');
    await this.db.transaction(async (tx) => {
      const { t, l } = await this.lockTask(tx, companyId, taskId);
      if (t.state !== 'open') throw new StockError('That job is already closed.', 'ALREADY_DONE');
      if (l.kind === 'pick' && t.fromBinId !== null) await this.bins.release(tx, { locationId: l.locationId, productId: t.productId, binId: t.fromBinId, lotId: t.lotId, quantity: t.quantity });
      await tx.update(stockTasks).set({ state: 'skipped', shortReason: why, doneBy: actor, doneAt: sql`now()` }).where(eq(stockTasks.id, taskId));
      await this.settle(tx, companyId, l.id, actor);
    });
  }

  // ── Managing lists ────────────────────────────────────────────────────────────────────────────────────────────

  /** Gives a list to a person (or takes it back with no one). */
  async assign(companyId: string, actor: string, listId: string, assigneeUserId: string | null, version?: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [l] = await tx.select().from(stockTaskLists).where(and(eq(stockTaskLists.id, listId), eq(stockTaskLists.companyId, companyId))).for('update').limit(1);
      if (l === undefined) throw new StockError('That list could not be found.', 'NOT_FOUND');
      if (version !== undefined && l.version !== version) throw new StockError('Someone else changed this list. Reload to see their change.', 'STALE');
      if (['done', 'partly_done', 'cancelled'].includes(l.state)) throw new StockError('That list is finished.', 'FINISHED');
      await tx.update(stockTaskLists).set({ assigneeUserId, state: nextStateAfterAssign(l.state as TaskListState, assigneeUserId !== null), assignedAt: assigneeUserId === null ? null : sql`now()`, version: sql`${stockTaskLists.version} + 1`, updatedAt: sql`now()` }).where(eq(stockTaskLists.id, listId));
      await this.log(tx, companyId, listId, 'assigned', actor, { to: assigneeUserId });
    });
  }

  async setPriority(companyId: string, actor: string, listId: string, priority: unknown): Promise<void> {
    const p = Number(priority);
    if (!Number.isInteger(p) || p < -9 || p > 9) throw new StockError('Priority is a whole number from -9 to 9; higher goes first.', 'BAD_INPUT');
    const done = await this.db.update(stockTaskLists).set({ priority: p, version: sql`${stockTaskLists.version} + 1`, updatedAt: sql`now()` }).where(and(eq(stockTaskLists.id, listId), eq(stockTaskLists.companyId, companyId), inArray(stockTaskLists.state, ['open', 'assigned', 'in_progress']))).returning({ id: stockTaskLists.id });
    if (done.length === 0) throw new StockError('That list could not be found, or it is finished.', 'NOT_FOUND');
    await this.decisionLog.record({ companyId, subject: { type: 'stock_task_list', id: listId }, action: 'stock.tasks.priority', actor: { type: 'user', id: actor }, outcome: { priority: p } });
  }

  /** Cancels a list with a reason. Stock held for its picks is let go; jobs already done stay done (a put-away has moved the goods). */
  async cancel(companyId: string, actor: string, listId: string, reason: unknown): Promise<void> {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    if (why === '') throw new StockError('Say why the list is being cancelled.', 'REASON_NEEDED');
    await this.db.transaction(async (tx) => {
      const [l] = await tx.select().from(stockTaskLists).where(and(eq(stockTaskLists.id, listId), eq(stockTaskLists.companyId, companyId))).for('update').limit(1);
      if (l === undefined) throw new StockError('That list could not be found.', 'NOT_FOUND');
      if (!canCancel(l.state as TaskListState)) throw new StockError('That list is already finished.', 'FINISHED');
      const jobs = await tx.select().from(stockTasks).where(eq(stockTasks.listId, listId)).orderBy(asc(stockTasks.sequence)).for('update');
      for (const t of jobs) {
        if (l.kind === 'pick' && t.fromBinId !== null) {
          // What is still held: all of an open job, or what was picked but has not left yet.
          const held = round((t.state === 'open' ? t.quantity - t.quantityDone : 0) + (t.quantityDone - t.quantityIssued));
          if (held > 0 && t.state !== 'cancelled') await this.bins.release(tx, { locationId: l.locationId, productId: t.productId, binId: t.fromBinId, lotId: t.lotId, quantity: held });
        }
        if (t.state === 'open') await tx.update(stockTasks).set({ state: 'cancelled' }).where(eq(stockTasks.id, t.id));
      }
      await tx.update(stockTaskLists).set({ state: 'cancelled', cancelledAt: sql`now()`, cancelledReason: why, finishedAt: sql`now()`, version: sql`${stockTaskLists.version} + 1`, updatedAt: sql`now()` }).where(eq(stockTaskLists.id, listId));
      await this.log(tx, companyId, listId, 'cancelled', actor, { number: l.number }, why);
    });
  }

  // ── Reading ───────────────────────────────────────────────────────────────────────────────────────────────────

  async page(
    companyId: string,
    input: { kind?: string; state?: string; locationId?: string; assigneeUserId?: string; cursor?: string | null; limit?: number },
  ): Promise<{ rows: Omit<ListView, 'tasks'>[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(input.limit ?? 30, 1), 100);
    const after = input.cursor === undefined || input.cursor === null || input.cursor === '' ? null : input.cursor.split('|');
    const found = [
      ...(await this.db.execute<{ id: string; number: string; kind: string; state: string; location_id: string; code: string; source_type: string | null; source_id: string | null; assignee: string | null; assignee_name: string | null; priority: number; note: string; created_at: string; assigned_at: string | null; started_at: string | null; finished_at: string | null; cancelled_reason: string | null; version: number; open: number; total: number }>(sql`
        SELECT l.id, l.number, l.kind, l.state, l.location_id, loc.code, l.source_type, l.source_id, l.assignee_user_id AS assignee, u.name AS assignee_name,
               l.priority, l.note, l.created_at::text, l.assigned_at::text, l.started_at::text, l.finished_at::text, l.cancelled_reason, l.version,
               (SELECT count(*)::int FROM stock_tasks t WHERE t.list_id = l.id AND t.state = 'open') AS open,
               (SELECT count(*)::int FROM stock_tasks t WHERE t.list_id = l.id) AS total
          FROM stock_task_lists l JOIN stock_locations loc ON loc.id = l.location_id LEFT JOIN users u ON u.id::text = l.assignee_user_id
         WHERE l.company_id = ${companyId}::uuid
           ${input.kind === undefined || input.kind === '' ? sql`` : sql`AND l.kind = ${input.kind}`}
           ${stateFilter(input.state)}
           ${input.locationId === undefined || input.locationId === '' ? sql`` : sql`AND l.location_id = ${input.locationId}::uuid`}
           ${input.assigneeUserId === undefined || input.assigneeUserId === '' ? sql`` : sql`AND l.assignee_user_id = ${input.assigneeUserId}`}
           ${after === null ? sql`` : sql`AND (l.priority, l.created_at, l.id) < (${Number(after[0])}::int, ${after[1]}::timestamptz, ${after[2]}::uuid)`}
         ORDER BY l.priority DESC, l.created_at DESC, l.id DESC LIMIT ${limit + 1}`)),
    ];
    const rows = found.slice(0, limit).map((r) => ({
      id: r.id,
      number: r.number,
      kind: r.kind as TaskKind,
      kindWords: TASK_KIND_WORDS[r.kind as TaskKind],
      state: r.state as TaskListState,
      locationId: r.location_id,
      locationCode: r.code,
      sourceType: r.source_type,
      sourceId: r.source_id,
      assigneeUserId: r.assignee,
      assigneeName: r.assignee_name,
      priority: r.priority,
      note: r.note,
      createdAt: r.created_at,
      assignedAt: r.assigned_at,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      cancelledReason: r.cancelled_reason,
      version: r.version,
      open: r.open,
      total: r.total,
    }));
    const last = found.length > limit ? found[limit - 1] : undefined;
    return { rows, nextCursor: last === undefined ? null : `${String(last.priority)}|${last.created_at}|${last.id}` };
  }

  async get(companyId: string, id: string): Promise<ListView> {
    const [l] = await this.db.select({ l: stockTaskLists, code: stockLocations.code }).from(stockTaskLists).innerJoin(stockLocations, eq(stockLocations.id, stockTaskLists.locationId)).where(and(eq(stockTaskLists.id, id), eq(stockTaskLists.companyId, companyId))).limit(1);
    if (l === undefined) throw new StockError('That list could not be found.', 'NOT_FOUND');
    const jobs = [
      ...(await this.db.execute<{ id: string; sequence: number; product_id: string; name: string; sku: string; lot_id: string | null; lot_code: string | null; expires_on: string | null; from_id: string | null; from_code: string | null; from_label: string | null; to_id: string | null; to_code: string | null; to_label: string | null; quantity: string; quantity_done: string; state: string; trace: string; short_reason: string | null; done_code: string | null; override_reason: string | null; done_by: string | null; done_at: string | null }>(sql`
        SELECT t.id, t.sequence, t.product_id, p.name, p.sku, t.lot_id::text AS lot_id, lt.code AS lot_code, lt.expires_on::text AS expires_on,
               t.from_bin_id::text AS from_id, fb.full_code AS from_code, fb.label_code AS from_label, t.to_bin_id::text AS to_id, tb.full_code AS to_code, tb.label_code AS to_label,
               t.quantity::text, t.quantity_done::text, t.state, t.trace, t.short_reason, db.full_code AS done_code, t.override_reason, t.done_by, t.done_at::text
          FROM stock_tasks t JOIN products p ON p.id = t.product_id
          LEFT JOIN stock_lots lt ON lt.id = t.lot_id LEFT JOIN stock_bins fb ON fb.id = t.from_bin_id
          LEFT JOIN stock_bins tb ON tb.id = t.to_bin_id LEFT JOIN stock_bins db ON db.id = t.done_to_bin_id
         WHERE t.list_id = ${id}::uuid ORDER BY t.sequence`)),
    ];
    const [assignee] = l.l.assigneeUserId === null ? [] : [...(await this.db.execute<{ name: string | null }>(sql`SELECT name FROM users WHERE id::text = ${l.l.assigneeUserId} LIMIT 1`))];
    const unitOf = await baseUnitCodes(this.db, [...new Set(jobs.map((j) => j.product_id))]);
    const tasks: TaskView[] = jobs.map((j) => ({
      id: j.id,
      sequence: j.sequence,
      productId: j.product_id,
      productName: j.name,
      sku: j.sku,
      lotId: j.lot_id,
      lotCode: j.lot_code,
      expiresOn: j.expires_on,
      fromBinId: j.from_id,
      fromBinCode: j.from_code,
      fromBinLabel: j.from_label,
      toBinId: j.to_id,
      toBinCode: j.to_code,
      toBinLabel: j.to_label,
      quantity: Number(j.quantity),
      quantityDone: Number(j.quantity_done),
      unit: unitOf.get(j.product_id) ?? '',
      state: j.state,
      trace: j.trace,
      shortReason: j.short_reason,
      doneToBinCode: j.done_code,
      overrideReason: j.override_reason,
      doneBy: j.done_by,
      doneAt: j.done_at,
    }));
    return {
      id: l.l.id,
      number: l.l.number,
      kind: l.l.kind as TaskKind,
      kindWords: TASK_KIND_WORDS[l.l.kind as TaskKind],
      state: l.l.state as TaskListState,
      locationId: l.l.locationId,
      locationCode: l.code,
      sourceType: l.l.sourceType,
      sourceId: l.l.sourceId,
      assigneeUserId: l.l.assigneeUserId,
      assigneeName: assignee?.name ?? null,
      priority: l.l.priority,
      note: l.l.note,
      createdAt: l.l.createdAt.toISOString(),
      assignedAt: l.l.assignedAt?.toISOString() ?? null,
      startedAt: l.l.startedAt?.toISOString() ?? null,
      finishedAt: l.l.finishedAt?.toISOString() ?? null,
      cancelledReason: l.l.cancelledReason,
      version: l.l.version,
      open: tasks.filter((t) => t.state === 'open').length,
      total: tasks.length,
      tasks,
    };
  }

  /** The kind of list a job is on, so the right permission can be asked for before anything is read or changed. */
  async kindOfTask(companyId: string, taskId: string): Promise<TaskKind> {
    const [r] = await this.db.select({ kind: stockTaskLists.kind }).from(stockTasks).innerJoin(stockTaskLists, eq(stockTaskLists.id, stockTasks.listId)).where(and(eq(stockTasks.id, taskId), eq(stockTasks.companyId, companyId))).limit(1);
    if (r === undefined) throw new StockError('That job could not be found.', 'NOT_FOUND');
    return r.kind as TaskKind;
  }

  /** What a bin row holds for open picks, for the integrity check and the bin screen. */
  async heldIn(binId: string): Promise<number> {
    const [r] = await this.db.select({ n: sql<number>`coalesce(sum(${stockBinBalances.allocated}), 0)::float8` }).from(stockBinBalances).where(eq(stockBinBalances.binId, binId));
    return r?.n ?? 0;
  }
}
