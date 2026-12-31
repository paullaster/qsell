import { createHmac, randomBytes } from 'node:crypto';
import { baseCurrencyOf } from '@/server/domains/currencies/base';
import { moneyWords } from '@/lib/money-words';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { customerLedgerEntries, customers, products, reasonCodes, salesReps, unitsOfMeasure, users, vanDayKeys, vanDays, vanOfflineDocs, vanOfflineSettings, vanVisits } from '@/server/db/drizzle/schema';
import type { Actor } from '@/server/kernel/context';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { ReasonCodes, ReasonInput } from '@/server/kernel/reason-codes/service';
import { decryptCredentials, encryptCredentials } from '@/server/domains/payments/crypto';
import type { CashSaleService } from '@/server/domains/selling/cash-sales/cash-sale-service';
import type { SalesOrderService } from '@/server/domains/selling/sales-order-service';
import { readDayStatus } from '@/lib/van-sales/days';
import { isId } from '@/lib/van-sales/people';
import { OFFLINE_DEFAULTS, canonicalDoc, creditRoom, creditRoomProblem, limitsProblem, parseOfflineDoc, sameSignature, waitProblem, type OfflineKind, type OfflineLimits, type SignedOfflineDoc } from '@/lib/van-sales/offline';
import { VanSalesError } from './errors';
import { ownDay } from './own-day';
import type { VanDayService } from './days';
import type { VanLoadService } from './loads';
import type { VanRunService } from './run';
import type { VanSaleService } from './sales';
import type { VanCollectionService } from './collections';
import { UNFINISHED_WORDS, type VanReturnService } from './returns';

export type OfflineStatus = 'accepted' | 'needs_review' | 'parked' | 'rejected' | 'discarded';
export type IngestResult =
  | { ok: true; status: 'accepted' | 'needs_review'; result: string | null; flags: string[] }
  | { ok: true; status: 'parked' | 'rejected' | 'discarded'; reason: string; flags: string[] }
  | { ok: false; error: string };

export interface PackVisit {
  id: string;
  sequence: number;
  status: string;
  customerId: string;
  name: string;
  phone: string | null;
  place: string | null;
  pin: { lat: number; lng: number } | null;
  blocked: boolean;
  /** What the customer owes and may still be given on account; null for a customer without a credit account. */
  credit: { limit: number; owed: number; available: number } | null;
  /** The customer's price for one of each product on the van, tax included, as the server works it out now. */
  prices: Record<string, number>;
  /** What the customer owes in all (invoices not yet paid, less credit they hold), for taking a payment. */
  owed: number;
  /** Recent cash sales from this van that goods can still be returned from. */
  returnable: PackReturnable[];
}
export interface PackReturnable {
  orderId: string;
  orderNumber: string;
  lines: { productId: string; description: string; unitPrice: number; remaining: number }[];
}

export interface VanPack {
  dayId: string;
  dayNumber: string;
  date: string;
  /** The key this day signs its offline documents with. */
  secret: string;
  serverTime: string;
  limits: OfflineLimits;
  /** What may still be put on accounts with no signal today. */
  creditRoom: number;
  mayOrder: boolean;
  maySell: boolean;
  maySellOnCredit: boolean;
  visits: PackVisit[];
  products: { id: string; sku: string; name: string; onVan: number; decimals: number }[];
  methods: { id: string; name: string; kind: string; requiresReference: boolean }[];
  /** How a customer is paid back from the van with no signal: cash from the van's till. */
  refundMethods: { id: string; name: string }[];
  returnReasons: { code: string; label: string; requiresComment: boolean }[];
}

export interface ReviewRow {
  id: string;
  docKey: string;
  kind: OfflineKind;
  deviceRef: string;
  deviceTime: string;
  receivedAt: string;
  status: OfflineStatus;
  flags: string[];
  reason: string | null;
  result: string | null;
  total: number | null;
  dayId: string;
  dayNumber: string;
  customerName: string;
  repName: string;
}

const seal = (secret: string): string => JSON.stringify(encryptCredentials({ secret }));
const unseal = (stored: string): string => {
  const opened = decryptCredentials(JSON.parse(stored) as never);
  const secret = opened?.secret;
  return typeof secret === 'string' ? secret : '';
};
export const signDoc = (secret: string, doc: Parameters<typeof canonicalDoc>[0]): string => createHmac('sha256', secret).update(canonicalDoc(doc)).digest('hex');
/** The money a document is for, where it has one. */
const totalOf = (b: SignedOfflineDoc['body']): number | null => {
  if (b.kind === 'sale' || b.kind === 'order' || b.kind === 'return') return b.total;
  return b.kind === 'collect' ? b.amount : null;
};
const SHORT_STOCK = /insufficient|not enough|short of|out of stock/i;

/**
 * Working from a van with no connection, and bringing it in safely when the connection returns (docs/architecture/van-sales.md §9). The phone keeps a pack
 * (the day, its customers and their prices, the van's stock, the day's key) and writes each visit step, sale and order with its own reference, signed. On
 * sync each is checked and then made through the same services as when online: a sale at the price the customer was charged, an order priced by the
 * server. What cannot be done is kept whole and shown to a person, never dropped; what differs from today is flagged.
 */
export class VanOfflineService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly decisions: DecisionLog,
    private readonly reasons: ReasonCodes,
    private readonly days: VanDayService,
    private readonly loads: VanLoadService,
    private readonly run: VanRunService,
    private readonly sales: VanSaleService,
    private readonly cashSales: CashSaleService,
    private readonly salesOrders: SalesOrderService,
    private readonly collections: VanCollectionService,
    private readonly returns: VanReturnService,
  ) {}

  // ── The setting (its own permission) ───────────────────────────────────

  async settings(companyId: string): Promise<{ enabled: boolean; limits: OfflineLimits; version: number; updatedBy: string | null; updatedAt: string | null }> {
    const [row] = await this.db.select().from(vanOfflineSettings).where(eq(vanOfflineSettings.companyId, companyId)).limit(1);
    if (row === undefined) return { enabled: false, limits: { ...OFFLINE_DEFAULTS }, version: 0, updatedBy: null, updatedAt: null };
    return { enabled: row.enabled, limits: { maxCreditPerDay: Number(row.maxCreditPerDay), maxHours: row.maxHours }, version: row.version, updatedBy: row.updatedBy, updatedAt: row.updatedAt.toISOString() };
  }

  async saveSettings(companyId: string, actor: Actor, next: { enabled: boolean; limits: OfflineLimits }, reason: ReasonInput): Promise<void> {
    const problem = limitsProblem(next.limits);
    if (problem !== null) throw new VanSalesError(problem);
    const why = await this.reasons.require(companyId, reason, 'offline_configuration');
    await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(vanOfflineSettings).where(eq(vanOfflineSettings.companyId, companyId)).limit(1).for('update');
      const values = { enabled: next.enabled, maxCreditPerDay: String(next.limits.maxCreditPerDay), maxHours: next.limits.maxHours, updatedBy: actor.id ?? 'system', updatedAt: new Date() };
      if (before === undefined) await tx.insert(vanOfflineSettings).values({ companyId, ...values });
      else await tx.update(vanOfflineSettings).set({ ...values, version: before.version + 1 }).where(eq(vanOfflineSettings.companyId, companyId));
      await this.decisions.record({ companyId, actor, subject: { type: 'van_offline_settings', id: companyId }, action: 'van_offline_settings.changed', reason: why, inputs: before === undefined ? {} : { enabled: before.enabled, maxCreditPerDay: Number(before.maxCreditPerDay), maxHours: before.maxHours }, outcome: { enabled: next.enabled, ...next.limits } }, tx);
    });
  }

  // ── The pack, while online ─────────────────────────────────────────────

  private async secretOf(dayId: string, companyId: string): Promise<string> {
    const [row] = await this.db.select().from(vanDayKeys).where(eq(vanDayKeys.dayId, dayId)).limit(1);
    if (row !== undefined) return unseal(row.secret);
    const secret = randomBytes(32).toString('hex');
    await this.db.insert(vanDayKeys).values({ dayId, companyId, secret: seal(secret) }).onConflictDoNothing();
    const [again] = await this.db.select().from(vanDayKeys).where(eq(vanDayKeys.dayId, dayId)).limit(1);
    return again === undefined ? secret : unseal(again.secret);
  }

  /** What the day's offline credit sales came to so far (accepted, waiting or parked), so the phone knows the room left. */
  private async creditSoFar(dayId: string): Promise<number> {
    const [row] = await this.db.select({ n: sql<string>`COALESCE(SUM(${vanOfflineDocs.total}), 0)::text` }).from(vanOfflineDocs).where(and(eq(vanOfflineDocs.dayId, dayId), eq(vanOfflineDocs.kind, 'sale'), sql`${vanOfflineDocs.payload}->'body'->>'sale' = 'credit'`, inArray(vanOfflineDocs.status, ['accepted', 'needs_review', 'parked'])));
    return Number(row?.n ?? 0);
  }

  /** Everything the phone needs to work the day with no connection. Only for the day's own rep, while online and the day is out. */
  async pack(companyId: string, actor: Actor, dayId: string, maySell: boolean): Promise<VanPack> {
    const settings = await this.settings(companyId);
    if (!settings.enabled) throw new VanSalesError('Working with no signal is switched off.');
    const own = await ownDay(this.db, companyId, actor, dayId, maySell);
    if (readDayStatus(own.d.status) !== 'out') throw new VanSalesError('The phone is made ready while the day is out on the route.');
    const detail = await this.days.find(companyId, dayId);
    if (detail === null) throw new VanSalesError('That day could not be found.');
    const onVan = own.vanLocationId === null ? [] : (await this.loads.onVan(companyId, dayId)).filter((r) => r.onHand - r.reserved > 0);
    const who = { userId: actor.id ?? '', branchId: null };
    const ids = detail.visits.filter((v) => v.status === 'planned' || v.status === 'arrived').slice(0, 150).map((v) => v.customerId);
    const people = ids.length === 0 ? [] : await this.db.select({ id: customers.id, blocked: customers.blocked, isActive: customers.isActive }).from(customers).where(inArray(customers.id, ids));
    const [owing, recent, refundChoices, reasonRows] = await Promise.all([
      ids.length === 0 ? Promise.resolve([]) : this.db.select({ customerId: customerLedgerEntries.customerId, owed: sql<string>`COALESCE(SUM(${customerLedgerEntries.remainingAmount}), 0)::text` }).from(customerLedgerEntries).where(and(eq(customerLedgerEntries.companyId, companyId), inArray(customerLedgerEntries.customerId, ids), sql`${customerLedgerEntries.remainingAmount} <> 0`)).groupBy(customerLedgerEntries.customerId),
      own.vanLocationId === null ? Promise.resolve([]) : this.returns.recentFor(companyId, dayId, ids),
      this.returns.refundMethods(companyId),
      this.db.select({ code: reasonCodes.code, label: reasonCodes.description, requiresComment: reasonCodes.requiresComment }).from(reasonCodes).where(and(eq(reasonCodes.companyId, companyId), eq(reasonCodes.isActive, true), sql`jsonb_array_length(${reasonCodes.appliesTo}) = 0`)).orderBy(reasonCodes.description).limit(60),
    ]);
    const visits: PackVisit[] = [];
    for (const v of detail.visits.filter((x) => x.status === 'planned' || x.status === 'arrived').slice(0, 150)) {
      const person = people.find((p) => p.id === v.customerId);
      const position = await this.salesOrders.creditPosition(companyId, v.customerId, 'credit_sale');
      const prices: Record<string, number> = {};
      if (onVan.length > 0) {
        const priced = await this.cashSales.price(companyId, who, { customerId: v.customerId, lines: onVan.map((p) => ({ productId: p.productId, quantity: 1 })) }).catch(() => null);
        if (priced?.ok === true) for (const l of priced.lines) prices[l.productId] = l.unitPrice;
      }
      visits.push({ id: v.id, sequence: v.sequence, status: v.status, customerId: v.customerId, name: v.customerName, phone: v.customerPhone, place: v.customerPlace, pin: v.pin, blocked: person === undefined || !person.isActive || person.blocked !== 'none', credit: position?.hasCreditAccount === true ? { limit: position.creditLimit, owed: position.balance, available: position.available } : null, prices, owed: Math.max(0, Number(owing.find((o) => o.customerId === v.customerId)?.owed ?? 0)), returnable: recent.filter((r) => r.customerId === v.customerId).map((r) => ({ orderId: r.orderId, orderNumber: r.orderNumber, lines: r.lines.map((l) => ({ productId: l.productId, description: l.description, unitPrice: l.unitPrice, remaining: l.remainingQuantity })) })) });
    }
    const places = onVan.length === 0 ? [] : await this.db.select({ id: products.id, decimals: unitsOfMeasure.decimals }).from(products).leftJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId)).where(inArray(products.id, onVan.map((p) => p.productId)));
    const units = onVan.map((p) => ({ id: p.productId, sku: p.sku, name: p.productName, onVan: p.onHand - p.reserved, decimals: places.find((x) => x.id === p.productId)?.decimals ?? 0 }));
    return {
      dayId,
      dayNumber: own.d.number,
      date: own.d.dayDate,
      secret: await this.secretOf(dayId, companyId),
      serverTime: new Date().toISOString(),
      limits: settings.limits,
      creditRoom: creditRoom(settings.limits.maxCreditPerDay, await this.creditSoFar(dayId)),
      mayOrder: own.d.mode !== 'van_sell',
      maySell: own.vanLocationId !== null && own.d.mode !== 'pre_sell',
      maySellOnCredit: own.limits.maySellOnCredit,
      visits,
      products: units,
      methods: await this.cashSales.tenderMethods(companyId, own.d.branchId, 'van_sales'),
      refundMethods: own.vanLocationId === null ? [] : refundChoices.filter((m) => m.kind === 'cash').map((m) => ({ id: m.id, name: m.name })),
      returnReasons: reasonRows,
    };
  }

  // ── Bringing a document in ─────────────────────────────────────────────

  private async keep(companyId: string, doc: SignedOfflineDoc, status: OfflineStatus, input: { flags?: string[]; reason?: string; result?: string | null }): Promise<void> {
    const b = doc.body;
    const total = totalOf(b);
    await this.db.insert(vanOfflineDocs).values({ companyId, dayId: doc.dayId, visitId: doc.visitId, docKey: doc.key, kind: doc.body.kind, deviceRef: doc.deviceRef, deviceTime: new Date(doc.deviceTime), status, flags: input.flags ?? [], reason: input.reason ?? null, result: input.result ?? null, total: total === null ? null : total.toFixed(2), payload: JSON.parse(JSON.stringify(doc)) as Record<string, unknown> });
  }

  private answerFor(row: typeof vanOfflineDocs.$inferSelect): IngestResult {
    if (row.status === 'accepted' || row.status === 'needs_review') return { ok: true, status: row.status, result: row.result, flags: row.flags };
    return { ok: true, status: row.status as 'parked' | 'rejected' | 'discarded', reason: row.reason ?? '', flags: row.flags };
  }

  /**
   * Takes in one document from a phone: the day must be the sender's own and still out, the signature must be the one the day's key makes, the limits must
   * hold, and then it is made through the normal services. What cannot be done is kept, never dropped: refused (changed, too late, past a limit, not
   * allowed) or parked (the stock is not on the van). Sending it again changes nothing.
   */
  async ingest(companyId: string, who: { userId: string }, raw: unknown, maySell: boolean): Promise<IngestResult> {
    const settings = await this.settings(companyId);
    if (!settings.enabled) return { ok: false, error: 'Working with no signal is switched off, so this cannot be taken in.' };
    const read = parseOfflineDoc(raw);
    if (!read.ok) return { ok: false, error: read.error };
    const doc = read.doc;
    const [day] = await this.db.select({ d: vanDays, repUser: salesReps.userId }).from(vanDays).innerJoin(salesReps, eq(salesReps.id, vanDays.repId)).where(and(eq(vanDays.id, doc.dayId), eq(vanDays.companyId, companyId))).limit(1);
    if (day?.repUser !== who.userId) return { ok: false, error: 'This is not from one of your days.' };
    const [existing] = await this.db.select().from(vanOfflineDocs).where(eq(vanOfflineDocs.docKey, doc.key)).limit(1);
    if (existing !== undefined) return this.answerFor(existing);
    const actor: Actor = { type: 'user', id: who.userId };
    const refuse = async (reason: string, flags: string[] = []): Promise<IngestResult> => {
      const [visit] = await this.db.select({ id: vanVisits.id }).from(vanVisits).where(and(eq(vanVisits.id, doc.visitId), eq(vanVisits.dayId, doc.dayId))).limit(1);
      if (visit === undefined) return { ok: false, error: 'The visit of this document is not on this day.' };
      await this.keep(companyId, doc, 'rejected', { reason, flags });
      await this.decisions.record({ companyId, actor, subject: { type: 'van_offline_doc', id: doc.key }, action: 'van_offline_doc.rejected', outcome: { reason, kind: doc.body.kind, deviceRef: doc.deviceRef } });
      return { ok: true, status: 'rejected', reason, flags };
    };
    const [visit] = await this.db.select({ id: vanVisits.id }).from(vanVisits).where(and(eq(vanVisits.id, doc.visitId), eq(vanVisits.dayId, doc.dayId))).limit(1);
    if (visit === undefined) return { ok: false, error: 'The visit of this document is not on this day.' };
    if (readDayStatus(day.d.status) !== 'out') return await refuse('The day is no longer out on the route, so this cannot be added to it.');
    const secret = await this.secretOf(doc.dayId, companyId);
    if (!sameSignature(signDoc(secret, doc), doc.signature)) return await refuse('This was changed after it was written (its signature does not match).');
    const waited = Date.now() - Date.parse(doc.deviceTime);
    const late = waitProblem(waited, settings.limits.maxHours);
    if (late !== null) return await refuse(late);
    if (doc.body.kind === 'sale' && doc.body.sale === 'credit') {
      const over = creditRoomProblem({ limit: settings.limits.maxCreditPerDay, soFar: await this.creditSoFar(doc.dayId), total: doc.body.total });
      if (over !== null) return await refuse(over);
    }
    return await this.make(companyId, actor, doc, waited < -5 * 60_000 ? ['clock_ahead'] : [], maySell);
  }

  /** Makes what a document says through the normal services (also used again for a parked one once its shortage is put right). */
  private async make(companyId: string, actor: Actor, doc: SignedOfflineDoc, startFlags: string[], maySell: boolean): Promise<IngestResult> {
    const flags = [...startFlags];
    const dayId = doc.dayId;
    let result: string | null = null;
    try {
      const b = doc.body;
      switch (b.kind) {
        case 'arrive':
          await this.run.arrive(companyId, actor, dayId, doc.visitId, { position: b.position === null ? null : { latitude: b.position.lat, longitude: b.position.lng }, deviceTime: doc.deviceTime }, maySell);
          break;
        case 'finish':
          await this.run.finish(companyId, actor, dayId, doc.visitId, { outcome: b.outcome, reason: b.reason }, maySell);
          break;
        case 'skip':
          await this.run.skip(companyId, actor, dayId, doc.visitId, b.reason, maySell);
          break;
        case 'closed_shop':
          await this.run.closedShop(companyId, actor, dayId, doc.visitId, '', maySell);
          break;
        case 'sale': {
          const made = await this.sales.sellOffline(companyId, actor, dayId, { visitId: doc.visitId, key: doc.key, sale: b.sale, lines: b.lines, tenders: b.tenders, total: b.total }, maySell);
          flags.push(...made.flags);
          result = made.sale.orderNumber;
          break;
        }
        case 'order': {
          const priced = await this.sales.price(companyId, actor, dayId, { visitId: doc.visitId, kind: 'order', lines: b.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) }, maySell).catch(() => null);
          if (priced !== null && Math.abs(priced.total - b.total) > 0.005) flags.push('price_differs');
          const order = await this.sales.order(companyId, actor, dayId, { visitId: doc.visitId, saleKey: doc.key, neededOn: b.neededOn, lines: b.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) }, maySell);
          result = order.orderNumber;
          break;
        }
        case 'collect': {
          const made = await this.collections.collect(companyId, actor, dayId, { visitId: doc.visitId, methodId: b.methodId, amount: b.amount, reference: b.reference, key: doc.key }, maySell, true);
          if (made.surplus > 0) flags.push('paid_more_than_owed');
          result = made.receiptNumber;
          break;
        }
        case 'return': {
          const made = await this.returns.take(companyId, actor, dayId, { visitId: doc.visitId, orderId: b.orderId, lines: b.lines, reason: { code: b.reasonCode, text: b.reasonText }, restock: b.restock, refund: { methodId: b.refundMethodId, phone: '' }, key: doc.key }, maySell);
          if (Math.abs(made.amount - b.total) > 0.005) flags.push('amount_differs');
          result = `${moneyWords(made.amount, await baseCurrencyOf(this.db, companyId))} paid back`;
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof VanSalesError)) throw error;
      // The stock is not on the van yet: kept whole, shown to a person, and tried again once put right. A step that fails only because an earlier document of the
      // same visit is parked waits behind it (the finish of a visit whose sale is parked). Anything else the rules refuse is refused.
      // A return that stopped half way is kept for the office to finish (nothing is done twice), not refused.
      const unfinished = error.message.includes(UNFINISHED_WORDS);
      const behind = !SHORT_STOCK.test(error.message) && !unfinished && (await this.parkedAt(doc.visitId, doc.key));
      const status: OfflineStatus = SHORT_STOCK.test(error.message) || unfinished || behind ? 'parked' : 'rejected';
      const why = behind ? `Waiting for an earlier document of this visit: ${error.message}` : error.message;
      const [kept] = await this.db.select().from(vanOfflineDocs).where(eq(vanOfflineDocs.docKey, doc.key)).limit(1);
      if (kept === undefined) await this.keep(companyId, doc, status, { flags, reason: why });
      else await this.db.update(vanOfflineDocs).set({ status, reason: why, flags, updatedAt: new Date() }).where(eq(vanOfflineDocs.id, kept.id));
      if (status === 'rejected') await this.decisions.record({ companyId, actor, subject: { type: 'van_offline_doc', id: doc.key }, action: 'van_offline_doc.rejected', outcome: { reason: error.message, kind: doc.body.kind, deviceRef: doc.deviceRef } });
      return { ok: true, status, reason: why, flags };
    }
    const status: OfflineStatus = flags.length > 0 ? 'needs_review' : 'accepted';
    const [kept] = await this.db.select().from(vanOfflineDocs).where(eq(vanOfflineDocs.docKey, doc.key)).limit(1);
    if (kept === undefined) await this.keep(companyId, doc, status, { flags, result });
    else await this.db.update(vanOfflineDocs).set({ status, flags, reason: null, result, updatedAt: new Date() }).where(eq(vanOfflineDocs.id, kept.id));
    await this.decisions.record({ companyId, actor, subject: { type: 'van_offline_doc', id: doc.key }, action: 'van_offline_doc.accepted', outcome: { kind: doc.body.kind, deviceRef: doc.deviceRef, result, flags } });
    return { ok: true, status: status === 'needs_review' ? 'needs_review' : 'accepted', result, flags };
  }

  // ── What needs a person ────────────────────────────────────────────────

  async review(companyId: string): Promise<ReviewRow[]> {
    const rows = await this.db
      .select({ d: vanOfflineDocs, dayNumber: vanDays.number, customer: customers.name, rep: users.name })
      .from(vanOfflineDocs)
      .innerJoin(vanDays, eq(vanDays.id, vanOfflineDocs.dayId))
      .innerJoin(vanVisits, eq(vanVisits.id, vanOfflineDocs.visitId))
      .innerJoin(customers, eq(customers.id, vanVisits.customerId))
      .innerJoin(salesReps, eq(salesReps.id, vanDays.repId))
      .leftJoin(users, sql`${users.id}::text = ${salesReps.userId}::text`)
      .where(and(eq(vanOfflineDocs.companyId, companyId), inArray(vanOfflineDocs.status, ['needs_review', 'parked', 'rejected'])))
      .orderBy(desc(vanOfflineDocs.receivedAt))
      .limit(200);
    return rows.map((r) => ({ id: r.d.id, docKey: r.d.docKey, kind: r.d.kind as OfflineKind, deviceRef: r.d.deviceRef, deviceTime: r.d.deviceTime.toISOString(), receivedAt: r.d.receivedAt.toISOString(), status: r.d.status as OfflineStatus, flags: r.d.flags, reason: r.d.reason, result: r.d.result, total: r.d.total === null ? null : Number(r.d.total), dayId: r.d.dayId, dayNumber: r.dayNumber, customerName: r.customer, repName: r.rep ?? '' }));
  }

  /** Whether another document of this visit is parked: one that follows it cannot be done before it is. */
  private async parkedAt(visitId: string, exceptKey: string): Promise<boolean> {
    const [row] = await this.db.select({ id: vanOfflineDocs.id }).from(vanOfflineDocs).where(and(eq(vanOfflineDocs.visitId, visitId), eq(vanOfflineDocs.status, 'parked'), sql`${vanOfflineDocs.docKey} <> ${exceptKey}::uuid`)).limit(1);
    return row !== undefined;
  }

  /** What from the phone still needs a person on this day: parked or refused (a document accepted with a difference does not stop the day). */
  async needingAttention(dayId: string): Promise<number> {
    if (!isId(dayId)) return 0;
    const [row] = await this.db.select({ n: sql<string>`COUNT(*)::text` }).from(vanOfflineDocs).where(and(eq(vanOfflineDocs.dayId, dayId), inArray(vanOfflineDocs.status, ['parked', 'rejected'])));
    return Number(row?.n ?? 0);
  }

  /** Tries a parked document again (after the stock was put right): it is made as the day's rep, from what was received. */
  async retryParked(companyId: string, id: string): Promise<IngestResult> {
    if (!isId(id)) return { ok: false, error: 'That could not be found.' };
    const [row] = await this.db.select().from(vanOfflineDocs).where(and(eq(vanOfflineDocs.id, id), eq(vanOfflineDocs.companyId, companyId))).limit(1);
    if (row === undefined) return { ok: false, error: 'That could not be found.' };
    if (row.status !== 'parked') return { ok: false, error: 'Only a parked document can be tried again.' };
    const [day] = await this.db.select({ repUser: salesReps.userId }).from(vanDays).innerJoin(salesReps, eq(salesReps.id, vanDays.repId)).where(eq(vanDays.id, row.dayId)).limit(1);
    const read = parseOfflineDoc(row.payload);
    if (day === undefined || !read.ok) return { ok: false, error: read.ok ? 'The day of this document could not be found.' : read.error };
    return await this.make(companyId, { type: 'user', id: day.repUser }, read.doc, row.flags, true);
  }

  /** Gives a parked or refused document up, with a reason that is kept: it is not in the books and what it was about is accounted for another way. */
  async discard(companyId: string, actor: Actor, id: string, reason: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const text = reason.trim();
    if (text.length < 3 || text.length > 200) return { ok: false, error: 'Say why, in 3 to 200 characters.' };
    if (!isId(id)) return { ok: false, error: 'That could not be found.' };
    const [row] = await this.db.select().from(vanOfflineDocs).where(and(eq(vanOfflineDocs.id, id), eq(vanOfflineDocs.companyId, companyId))).limit(1);
    if (row === undefined) return { ok: false, error: 'That could not be found.' };
    if (row.status !== 'parked' && row.status !== 'rejected') return { ok: false, error: 'Only a parked or refused document can be given up.' };
    await this.db.transaction(async (tx) => {
      await tx.update(vanOfflineDocs).set({ status: 'discarded', reason: `Given up: ${text}`, updatedAt: new Date() }).where(eq(vanOfflineDocs.id, id));
      await this.decisions.record({ companyId, actor, subject: { type: 'van_offline_doc', id: row.docKey }, action: 'van_offline_doc.discarded', outcome: { was: row.status, reason: text, kind: row.kind, deviceRef: row.deviceRef } }, tx);
    });
    return { ok: true };
  }

  /** A document accepted with a difference has been looked at: it leaves the review list. */
  async acknowledge(companyId: string, actor: Actor, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!isId(id)) return { ok: false, error: 'That could not be found.' };
    const [row] = await this.db.select().from(vanOfflineDocs).where(and(eq(vanOfflineDocs.id, id), eq(vanOfflineDocs.companyId, companyId))).limit(1);
    if (row?.status !== 'needs_review') return { ok: false, error: 'Only a document that needs a look can be marked as looked at.' };
    await this.db.transaction(async (tx) => {
      await tx.update(vanOfflineDocs).set({ status: 'accepted', updatedAt: new Date() }).where(eq(vanOfflineDocs.id, id));
      await this.decisions.record({ companyId, actor, subject: { type: 'van_offline_doc', id: row.docKey }, action: 'van_offline_doc.reviewed', outcome: { flags: row.flags } }, tx);
    });
    return { ok: true };
  }
}
