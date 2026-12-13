import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { stockBins, stockCountSchedules, stockLocations, stockDocuments } from '@/server/db/drizzle/schema';
import { checkSchedule, nextDue } from '@/lib/count-schedule';
import { businessDate } from '@/server/kernel/numbering/business-date';
import type { DecisionLog } from '@/server/kernel/decision-log/service';
import type { CountService } from './counts';
import { StockError } from './errors';

export interface ScheduleView {
  id: string;
  locationId: string;
  locationCode: string;
  name: string;
  scopeBinId: string | null;
  scopeCode: string | null;
  velocityClass: string | null;
  everyDays: number;
  nextDueOn: string;
  lastRunOn: string | null;
  blind: boolean;
  twoPerson: boolean;
  isActive: boolean;
  version: number;
}

/** When each part of a location is counted again. A job opens the counts that are due. Design: §16, §14.7. */
export class CountScheduleService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly counts: CountService,
    private readonly decisionLog: DecisionLog,
  ) {}

  async list(companyId: string, locationId?: string): Promise<ScheduleView[]> {
    const rows = await this.db
      .select({ s: stockCountSchedules, code: stockLocations.code, scope: stockBins.fullCode })
      .from(stockCountSchedules)
      .innerJoin(stockLocations, eq(stockLocations.id, stockCountSchedules.locationId))
      .leftJoin(stockBins, eq(stockBins.id, stockCountSchedules.scopeBinId))
      .where(and(eq(stockCountSchedules.companyId, companyId), locationId === undefined ? undefined : eq(stockCountSchedules.locationId, locationId)))
      .orderBy(asc(stockLocations.code), asc(stockCountSchedules.name))
      .limit(200);
    return rows.map(({ s, code, scope }) => ({ id: s.id, locationId: s.locationId, locationCode: code, name: s.name, scopeBinId: s.scopeBinId, scopeCode: scope, velocityClass: s.velocityClass, everyDays: s.everyDays, nextDueOn: s.nextDueOn, lastRunOn: s.lastRunOn, blind: s.blind, twoPerson: s.twoPerson, isActive: s.isActive, version: s.version }));
  }

  async save(companyId: string, id: string | null, locationId: string, input: { name?: unknown; everyDays?: unknown; nextDueOn?: unknown; velocityClass?: unknown; blind?: unknown; twoPerson?: unknown; scopeBinId?: unknown }, actor: string): Promise<{ id: string }> {
    const checked = checkSchedule(input, businessDate());
    if (!checked.ok) throw new StockError(checked.error, 'BAD_SCHEDULE');
    const v = checked.value;
    return await this.db.transaction(async (tx) => {
      const [loc] = await tx.select({ id: stockLocations.id, mode: stockLocations.binMode }).from(stockLocations).where(and(eq(stockLocations.id, locationId), eq(stockLocations.companyId, companyId))).limit(1);
      if (loc === undefined) throw new StockError('That location could not be found.', 'NOT_FOUND');
      if (loc.mode === 'off') throw new StockError('Counts by bin need a location that uses bins.', 'BINS_OFF');
      let scope: string | null = null;
      if (typeof input.scopeBinId === 'string' && input.scopeBinId !== '') {
        const [b] = await tx.select({ id: stockBins.id }).from(stockBins).where(and(eq(stockBins.id, input.scopeBinId), eq(stockBins.locationId, locationId), eq(stockBins.companyId, companyId))).limit(1);
        if (b === undefined) throw new StockError('That part of the layout could not be found in this location.', 'NOT_FOUND');
        scope = b.id;
      }
      const values = { locationId, name: v.name, scopeBinId: scope, velocityClass: v.velocityClass, everyDays: v.everyDays, nextDueOn: v.nextDueOn, blind: v.blind, twoPerson: v.twoPerson };
      if (id === null) {
        const [made] = await tx.insert(stockCountSchedules).values({ companyId, createdBy: actor, ...values }).returning({ id: stockCountSchedules.id });
        if (made === undefined) throw new StockError('The schedule could not be saved.', 'NOT_SAVED');
        await this.decisionLog.record({ companyId, subject: { type: 'stock_location', id: locationId }, action: 'stock.counts.scheduled', actor: { type: 'user', id: actor }, inputs: { name: v.name, everyDays: v.everyDays } }, tx);
        return made;
      }
      const done = await tx.update(stockCountSchedules).set({ ...values, version: sql`${stockCountSchedules.version} + 1` }).where(and(eq(stockCountSchedules.id, id), eq(stockCountSchedules.companyId, companyId))).returning({ id: stockCountSchedules.id });
      if (done.length === 0) throw new StockError('That schedule could not be found.', 'NOT_FOUND');
      return { id };
    });
  }

  async setActive(companyId: string, id: string, active: boolean, actor: string): Promise<void> {
    const done = await this.db.update(stockCountSchedules).set({ isActive: active, version: sql`${stockCountSchedules.version} + 1` }).where(and(eq(stockCountSchedules.id, id), eq(stockCountSchedules.companyId, companyId))).returning({ id: stockCountSchedules.id, locationId: stockCountSchedules.locationId });
    if (done[0] === undefined) throw new StockError('That schedule could not be found.', 'NOT_FOUND');
    await this.decisionLog.record({ companyId, subject: { type: 'stock_location', id: done[0].locationId }, action: active ? 'stock.counts.schedule_on' : 'stock.counts.schedule_off', actor: { type: 'user', id: actor } });
  }

  /**
   * Opens the counts that are due. A schedule whose last count is still open (being counted, handed in or waiting for approval) is
   * not opened again, so counts do not pile up. Each opened count is by bin, blind unless the schedule says otherwise.
   */
  async runDue(companyId: string, actor: string, today = businessDate()): Promise<{ opened: { schedule: string; number: string; lines: number }[]; skipped: number; failed: { schedule: string; error: string }[] }> {
    const due = await this.db.select().from(stockCountSchedules).where(and(eq(stockCountSchedules.companyId, companyId), eq(stockCountSchedules.isActive, true), lte(stockCountSchedules.nextDueOn, today))).orderBy(asc(stockCountSchedules.nextDueOn)).limit(100);
    const opened: { schedule: string; number: string; lines: number }[] = [];
    const failed: { schedule: string; error: string }[] = [];
    let skipped = 0;
    for (const s of due) {
      const [still] = await this.db.select({ id: stockDocuments.id }).from(stockDocuments).where(and(eq(stockDocuments.companyId, companyId), eq(stockDocuments.kind, 'count'), eq(stockDocuments.sourceType, 'count_schedule'), eq(stockDocuments.sourceId, s.id), sql`${stockDocuments.state} IN ('counting','counted','approved')`)).limit(1);
      if (still !== undefined) {
        skipped += 1;
        continue;
      }
      try {
        const made = await this.counts.open(companyId, { id: actor }, { locationId: s.locationId, mode: 'bin', blind: s.blind, twoPerson: s.twoPerson, ...(s.scopeBinId === null ? {} : { scopeBinId: s.scopeBinId }), ...(s.velocityClass === null ? {} : { velocityClass: s.velocityClass }), source: { type: 'count_schedule', id: s.id }, note: `Scheduled: ${s.name}` });
        if (made.lines === 0) {
          // Nothing is held there, so there is nothing to count: the empty count is cancelled and the schedule tried again tomorrow.
          await this.counts.cancel(companyId, { id: actor }, made.id, 'Nothing was held in that part of the location');
          failed.push({ schedule: s.name, error: 'Nothing is held in that part of the location, so there is nothing to count.' });
          await this.db.update(stockCountSchedules).set({ nextDueOn: nextDue(today, 1) }).where(eq(stockCountSchedules.id, s.id));
          continue;
        }
        opened.push({ schedule: s.name, number: made.number, lines: made.lines });
        await this.db.update(stockCountSchedules).set({ lastRunOn: today, nextDueOn: nextDue(today, s.everyDays) }).where(eq(stockCountSchedules.id, s.id));
      } catch (error) {
        // Nothing to count in that part, or the new ledger is not on: it is tried again tomorrow, and the reason is kept for the screen.
        failed.push({ schedule: s.name, error: error instanceof Error ? error.message : String(error) });
        await this.db.update(stockCountSchedules).set({ nextDueOn: nextDue(today, 1) }).where(eq(stockCountSchedules.id, s.id));
      }
    }
    return { opened, skipped, failed };
  }
}
