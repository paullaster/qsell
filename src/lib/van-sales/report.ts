/**
 * The van sales report (docs/architecture/van-sales.md §12), apart from the database: what one day contributes, how days are grouped by rep, route,
 * van or date, the figures worked out from the totals, and the file. Pure: the days are passed in.
 */
import { UTF8_BOM, toCsv } from '@/lib/csv';

export const REPORT_GROUPS = ['rep', 'route', 'van', 'day'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];
export const GROUP_WORDS: Record<ReportGroup, string> = { rep: 'Sales rep', route: 'Route', van: 'Van', day: 'Date' };

/** The longest stretch one report may cover, so a run stays quick. */
export const MAX_REPORT_DAYS = 366;

/** What one van day contributed: counted once from the day's own records. */
export interface DayFacts {
  dayId: string;
  dayDate: string;
  repId: string;
  repName: string;
  routeId: string;
  routeName: string;
  vanId: string | null;
  vanName: string | null;
  closed: boolean;
  visitsPlanned: number;
  visitsMade: number;
  visitsWithSale: number;
  cashSales: number;
  creditSales: number;
  ordersTaken: number;
  orderValue: number;
  lines: number;
  collections: number;
  returns: number;
  stockShortValue: number;
  cashVariance: number | null;
}

export interface ReportRow {
  key: string;
  label: string;
  days: number;
  visitsPlanned: number;
  visitsMade: number;
  visitsWithSale: number;
  /** Visits with a sale or an order, of visits made; none when no visit was made. */
  strikeRate: number | null;
  /** Visits made, of visits planned. */
  visitsAgainstPlan: number | null;
  cashSales: number;
  creditSales: number;
  ordersTaken: number;
  orderValue: number;
  /** What was sold and ordered, together. */
  totalValue: number;
  /** The average of a call that sold or ordered something. */
  dropSize: number | null;
  linesPerCall: number | null;
  collections: number;
  returns: number;
  stockShortValue: number;
  /** The sum of the tills' differences on days whose till was counted; none when no day's was. */
  cashVariance: number | null;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const ratio = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const average = (a: number, b: number): number | null => (b > 0 ? round2(a / b) : null);

function keyOf(group: ReportGroup, d: DayFacts): { key: string; label: string } {
  if (group === 'rep') return { key: d.repId, label: d.repName };
  if (group === 'route') return { key: d.routeId, label: d.routeName };
  if (group === 'van') return { key: d.vanId ?? 'none', label: d.vanName ?? 'No van (orders only)' };
  return { key: d.dayDate, label: d.dayDate };
}

/** Days grouped as asked; each row's figures are worked out from the group's totals, never averaged from the days' own. Most sold first (dates oldest first). */
export function groupDays(days: readonly DayFacts[], group: ReportGroup): ReportRow[] {
  const groups = new Map<string, { label: string; days: DayFacts[] }>();
  for (const d of days) {
    const { key, label } = keyOf(group, d);
    const g = groups.get(key) ?? { label, days: [] };
    g.days.push(d);
    groups.set(key, g);
  }
  const rows = [...groups.entries()].map(([key, g]): ReportRow => {
    const sum = (pick: (d: DayFacts) => number): number => round2(g.days.reduce((n, d) => n + pick(d), 0));
    const counted = g.days.filter((d) => d.cashVariance !== null);
    const visitsMade = sum((d) => d.visitsMade);
    const visitsWithSale = sum((d) => d.visitsWithSale);
    const totalValue = round2(sum((d) => d.cashSales) + sum((d) => d.creditSales) + sum((d) => d.orderValue));
    return {
      key, label: g.label, days: g.days.length,
      visitsPlanned: sum((d) => d.visitsPlanned), visitsMade, visitsWithSale,
      strikeRate: ratio(visitsWithSale, visitsMade),
      visitsAgainstPlan: ratio(visitsMade, sum((d) => d.visitsPlanned)),
      cashSales: sum((d) => d.cashSales), creditSales: sum((d) => d.creditSales), ordersTaken: sum((d) => d.ordersTaken), orderValue: sum((d) => d.orderValue),
      totalValue, dropSize: average(totalValue, visitsWithSale), linesPerCall: visitsWithSale > 0 ? Math.round((sum((d) => d.lines) / visitsWithSale) * 10) / 10 : null,
      collections: sum((d) => d.collections), returns: sum((d) => d.returns), stockShortValue: sum((d) => d.stockShortValue),
      cashVariance: counted.length === 0 ? null : round2(counted.reduce((n, d) => n + (d.cashVariance ?? 0), 0)),
    };
  });
  return rows.sort((a, b) => {
    if (group === 'day') return a.key.localeCompare(b.key);
    const byValue = b.totalValue - a.totalValue;
    return byValue === 0 ? a.label.localeCompare(b.label) : byValue;
  });
}

/** The totals row: the same figures worked out over every day, not added up from the rows' ratios. */
export function totalRow(days: readonly DayFacts[]): ReportRow | null {
  const [all] = groupDays(days.map((d) => ({ ...d, repId: 'all', repName: 'All' })), 'rep');
  return all ?? null;
}

/** The period a report opens on: the last thirty days, ending today (a date, yyyy-mm-dd, passed in). */
export function defaultPeriod(today: string): { from: string; to: string } {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 29);
  return { from: d.toISOString().slice(0, 10), to: today };
}

/** Why a period cannot be run, or null. Dates are yyyy-mm-dd. */
export function periodProblem(from: string, to: string): string | null {
  const ok = /^\d{4}-\d{2}-\d{2}$/;
  if (!ok.test(from) || !ok.test(to)) return 'Choose the first and last day.';
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 'Choose the first and last day.';
  if (b < a) return 'The last day is before the first.';
  if ((b - a) / 86_400_000 + 1 > MAX_REPORT_DAYS) return `A report covers at most ${String(MAX_REPORT_DAYS)} days. Choose a shorter period.`;
  return null;
}

const COLUMNS: { label: string; of: (r: ReportRow) => string | number | null }[] = [
  { label: 'Days', of: (r) => r.days },
  { label: 'Visits planned', of: (r) => r.visitsPlanned },
  { label: 'Visits made', of: (r) => r.visitsMade },
  { label: 'Visits with a sale or order', of: (r) => r.visitsWithSale },
  { label: 'Strike rate %', of: (r) => r.strikeRate },
  { label: 'Visits against plan %', of: (r) => r.visitsAgainstPlan },
  { label: 'Cash and M-Pesa sales', of: (r) => r.cashSales },
  { label: 'Sales on account', of: (r) => r.creditSales },
  { label: 'Orders taken', of: (r) => r.ordersTaken },
  { label: 'Value of orders taken', of: (r) => r.orderValue },
  { label: 'Total sold and ordered', of: (r) => r.totalValue },
  { label: 'Average drop', of: (r) => r.dropSize },
  { label: 'Lines per call', of: (r) => r.linesPerCall },
  { label: 'Collected', of: (r) => r.collections },
  { label: 'Taken back', of: (r) => r.returns },
  { label: 'Stock short (at cost)', of: (r) => r.stockShortValue },
  { label: 'Till difference', of: (r) => r.cashVariance },
];

export const REPORT_COLUMN_LABELS: readonly string[] = COLUMNS.map((c) => c.label);
export const cellsOf = (r: ReportRow): (string | number | null)[] => COLUMNS.map((c) => c.of(r));

/** Text in a cell that a spreadsheet could read as a formula is made plain. */
const safe = (text: string): string => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

/** The file: the grouping's name and the columns, a row for each, the totals, and what the file covers. */
export function reportCsv(input: { group: ReportGroup; rows: readonly ReportRow[]; totals: ReportRow | null; from: string; to: string; companyName: string; madeAt: string }): string {
  const out: string[][] = [[GROUP_WORDS[input.group], ...REPORT_COLUMN_LABELS]];
  const draw = (label: string, r: ReportRow): string[] => [safe(label), ...cellsOf(r).map((c) => (c === null ? '' : String(c)))];
  for (const r of input.rows) out.push(draw(r.label, r));
  if (input.totals !== null) out.push(draw('Total', input.totals));
  out.push([], ['Company', safe(input.companyName)], ['Report', 'Van sales'], ['Period', `${input.from} to ${input.to}`], ['Made', input.madeAt], ['Counts', 'Days that went out, from the day it left until it was closed. Cancelled and planned days are not included.']);
  return `${UTF8_BOM}${toCsv(out)}`;
}
