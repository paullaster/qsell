import { and, between, eq, inArray, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { orderItems, salesReps, salesRoutes, shifts, vanDayCollections, vanDayOrders, vanDayReturns, vanDayShortages, vanDays, vanVisits, vans } from '@/server/db/drizzle/schema';
import { MAX_REPORT_DAYS, groupDays, periodProblem, totalRow, type DayFacts, type ReportGroup, type ReportRow } from '@/lib/van-sales/report';
import { VanSalesError } from './errors';

/** Days that have gone out count; a planned, loading or cancelled day has sold nothing. */
const COUNTED = ['out', 'returning', 'reconciling', 'closed'];
/** The most days one run reads (a year of a large fleet); more is cut and said so. */
const MAX_DAYS = 20_000;

export interface VanReport {
  from: string;
  to: string;
  group: ReportGroup;
  rows: ReportRow[];
  totals: ReportRow | null;
  truncated: boolean;
}

const n = (v: string | null | undefined): number => Number(v ?? 0);

/**
 * The van sales report: what each day contributed, read once for the whole period (a handful of grouped queries, none per day), then grouped by the
 * rep, route, van or date asked for. Every figure comes from the day's own records, so it agrees with the day's screen.
 */
export class VanReportService {
  constructor(private readonly db: DrizzleDb) {}

  async report(companyId: string, input: { from: string; to: string; group: ReportGroup }): Promise<VanReport> {
    const problem = periodProblem(input.from, input.to);
    if (problem !== null) throw new VanSalesError(problem);
    const facts = await this.days(companyId, input.from, input.to);
    return { from: input.from, to: input.to, group: input.group, rows: groupDays(facts.days, input.group), totals: totalRow(facts.days), truncated: facts.truncated };
  }

  /** The days of the period with their figures (also what the file is made from). */
  async days(companyId: string, from: string, to: string): Promise<{ days: DayFacts[]; truncated: boolean }> {
    const inPeriod = and(eq(vanDays.companyId, companyId), between(vanDays.dayDate, from, to), inArray(vanDays.status, COUNTED));
    const found = await this.db
      .select({ d: vanDays, repName: salesReps.name, routeName: salesRoutes.name, vanName: vans.name, variance: shifts.variance, shiftStatus: shifts.status })
      .from(vanDays)
      .innerJoin(salesReps, eq(salesReps.id, vanDays.repId))
      .innerJoin(salesRoutes, eq(salesRoutes.id, vanDays.routeId))
      .leftJoin(vans, eq(vans.id, vanDays.vanId))
      .leftJoin(shifts, eq(shifts.id, vanDays.shiftId))
      .where(inPeriod)
      .orderBy(vanDays.dayDate, vanDays.id)
      .limit(MAX_DAYS + 1);
    const truncated = found.length > MAX_DAYS;
    const rows = truncated ? found.slice(0, MAX_DAYS) : found;

    const [visits, orderTotals, lines, collected, returned, short] = await Promise.all([
      this.db
        .select({
          dayId: vanVisits.dayId,
          planned: sql<string>`COUNT(*)`,
          made: sql<string>`COUNT(*) FILTER (WHERE ${vanVisits.status} IN ('arrived','done','closed_shop'))`,
          sold: sql<string>`COUNT(*) FILTER (WHERE ${vanVisits.outcome} IN ('sold','order_taken','sold_and_ordered'))`,
        })
        .from(vanVisits).innerJoin(vanDays, eq(vanDays.id, vanVisits.dayId)).where(inPeriod).groupBy(vanVisits.dayId),
      this.db
        .select({
          dayId: vanDayOrders.dayId,
          cash: sql<string>`COALESCE(SUM(${vanDayOrders.total}) FILTER (WHERE ${vanDayOrders.kind} = 'cash'), 0)`,
          credit: sql<string>`COALESCE(SUM(${vanDayOrders.total}) FILTER (WHERE ${vanDayOrders.kind} = 'credit'), 0)`,
          orders: sql<string>`COUNT(*) FILTER (WHERE ${vanDayOrders.kind} = 'order')`,
          orderValue: sql<string>`COALESCE(SUM(${vanDayOrders.total}) FILTER (WHERE ${vanDayOrders.kind} = 'order'), 0)`,
        })
        .from(vanDayOrders).innerJoin(vanDays, eq(vanDays.id, vanDayOrders.dayId)).where(inPeriod).groupBy(vanDayOrders.dayId),
      this.db
        .select({ dayId: vanDayOrders.dayId, lines: sql<string>`COUNT(${orderItems.id})` })
        .from(vanDayOrders).innerJoin(vanDays, eq(vanDays.id, vanDayOrders.dayId)).innerJoin(orderItems, eq(orderItems.orderId, vanDayOrders.orderId)).where(inPeriod).groupBy(vanDayOrders.dayId),
      this.db
        .select({ dayId: vanDayCollections.dayId, amount: sql<string>`SUM(${vanDayCollections.amount})` })
        .from(vanDayCollections).innerJoin(vanDays, eq(vanDays.id, vanDayCollections.dayId)).where(inPeriod).groupBy(vanDayCollections.dayId),
      this.db
        .select({ dayId: vanDayReturns.dayId, amount: sql<string>`SUM(${vanDayReturns.amount})` })
        .from(vanDayReturns).innerJoin(vanDays, eq(vanDays.id, vanDayReturns.dayId)).where(inPeriod).groupBy(vanDayReturns.dayId),
      this.db
        .select({ dayId: vanDayShortages.dayId, value: sql<string>`SUM(${vanDayShortages.value})` })
        .from(vanDayShortages).innerJoin(vanDays, eq(vanDays.id, vanDayShortages.dayId)).where(inPeriod).groupBy(vanDayShortages.dayId),
    ]);
    const by = <T extends { dayId: string }>(list: T[]): Map<string, T> => new Map(list.map((r) => [r.dayId, r]));
    const v = by(visits), o = by(orderTotals), l = by(lines), c = by(collected), r = by(returned), s = by(short);
    const days = rows.map((x): DayFacts => ({
      dayId: x.d.id, dayDate: x.d.dayDate, repId: x.d.repId, repName: x.repName, routeId: x.d.routeId, routeName: x.routeName, vanId: x.d.vanId, vanName: x.vanName, closed: x.d.status === 'closed',
      visitsPlanned: n(v.get(x.d.id)?.planned), visitsMade: n(v.get(x.d.id)?.made), visitsWithSale: n(v.get(x.d.id)?.sold),
      cashSales: n(o.get(x.d.id)?.cash), creditSales: n(o.get(x.d.id)?.credit), ordersTaken: n(o.get(x.d.id)?.orders), orderValue: n(o.get(x.d.id)?.orderValue),
      lines: n(l.get(x.d.id)?.lines), collections: n(c.get(x.d.id)?.amount), returns: n(r.get(x.d.id)?.amount), stockShortValue: n(s.get(x.d.id)?.value),
      cashVariance: x.shiftStatus === 'closed' && x.variance !== null ? Number(x.variance) : null,
    }));
    return { days, truncated };
  }
}

export { MAX_REPORT_DAYS };
