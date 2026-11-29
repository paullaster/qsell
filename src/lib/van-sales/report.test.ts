import { describe, expect, it } from 'vitest';
import { cellsOf, defaultPeriod, groupDays, periodProblem, REPORT_COLUMN_LABELS, reportCsv, totalRow, type DayFacts } from './report';

const day = (over: Partial<DayFacts> = {}): DayFacts => ({
  dayId: 'd1', dayDate: '2026-11-02', repId: 'r1', repName: 'Amina', routeId: 'rt1', routeName: 'Kiambu', vanId: 'v1', vanName: 'KDA 001A', closed: true,
  visitsPlanned: 10, visitsMade: 8, visitsWithSale: 6, cashSales: 5000, creditSales: 1000, ordersTaken: 2, orderValue: 3000, lines: 18, collections: 700, returns: 100, stockShortValue: 50, cashVariance: -20, ...over,
});

describe('grouping days', () => {
  it('works each row out from the group\'s totals', () => {
    const rows = groupDays([day(), day({ dayId: 'd2', dayDate: '2026-11-03', visitsPlanned: 10, visitsMade: 2, visitsWithSale: 0, cashSales: 0, creditSales: 0, orderValue: 0, lines: 0, cashVariance: null })], 'rep');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ days: 2, visitsPlanned: 20, visitsMade: 10, visitsWithSale: 6, strikeRate: 60, visitsAgainstPlan: 50, totalValue: 9000, dropSize: 1500, linesPerCall: 3, cashVariance: -20 });
  });
  it('splits by route, van and date, most sold first (dates oldest first)', () => {
    const days = [day(), day({ dayId: 'd2', dayDate: '2026-11-01', routeId: 'rt2', routeName: 'Thika', repId: 'r2', repName: 'Brian', vanId: null, vanName: null, cashSales: 100, creditSales: 0, orderValue: 0 })];
    expect(groupDays(days, 'route').map((r) => r.label)).toEqual(['Kiambu', 'Thika']);
    expect(groupDays(days, 'van').map((r) => r.label)).toEqual(['KDA 001A', 'No van (orders only)']);
    expect(groupDays(days, 'day').map((r) => r.label)).toEqual(['2026-11-01', '2026-11-02']);
    expect(groupDays(days, 'rep').map((r) => r.label)).toEqual(['Amina', 'Brian']);
  });
  it('leaves a ratio empty when there is nothing to divide by, and the till difference empty when no till was counted', () => {
    const [row] = groupDays([day({ visitsMade: 0, visitsWithSale: 0, visitsPlanned: 0, cashVariance: null, cashSales: 0, creditSales: 0, orderValue: 0 })], 'rep');
    expect(row).toMatchObject({ strikeRate: null, visitsAgainstPlan: null, dropSize: null, linesPerCall: null, cashVariance: null });
  });
  it('gives totals from every day, not from the rows\' ratios', () => {
    const a = day();
    const b = day({ dayId: 'd2', repId: 'r2', repName: 'Brian', visitsMade: 2, visitsWithSale: 2 });
    expect(totalRow([a, b])).toMatchObject({ visitsMade: 10, visitsWithSale: 8, strikeRate: 80 });
    expect(totalRow([])).toBeNull();
  });
});

describe('the period', () => {
  it('needs both days, in order, and no more than a year', () => {
    expect(periodProblem('2026-11-01', '2026-11-30')).toBeNull();
    expect(periodProblem('', '2026-11-30')).toContain('first and last');
    expect(periodProblem('2026-11-30', '2026-11-01')).toContain('before the first');
    expect(periodProblem('2026-02-30x', '2026-11-01')).toContain('first and last');
    expect(periodProblem('2025-01-01', '2026-01-02')).toContain('at most 366');
    expect(periodProblem('2026-01-01', '2026-12-31')).toBeNull();
  });
});

describe('the period it opens on', () => {
  it('is the last thirty days, ending today', () => {
    expect(defaultPeriod('2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(defaultPeriod('2026-01-10')).toEqual({ from: '2025-12-12', to: '2026-01-10' });
  });
});

describe('the file', () => {
  it('has a column for each figure, a totals row, and what it covers; names that look like formulas are made plain', () => {
    const rows = groupDays([day({ repName: '=HYPERLINK("x")' })], 'rep');
    const csv = reportCsv({ group: 'rep', rows, totals: totalRow([day()]), from: '2026-11-01', to: '2026-11-30', companyName: 'Duka', madeAt: '2026-11-30T10:00:00Z' });
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe(['Sales rep', ...REPORT_COLUMN_LABELS].join(','));
    expect(lines[1]).toMatch(/^"?'=HYPERLINK/);
    expect(lines[2]?.startsWith('Total,')).toBe(true);
    expect(csv).toContain('Period,2026-11-01 to 2026-11-30');
    expect(cellsOf(rows[0] ?? ({} as never))).toHaveLength(REPORT_COLUMN_LABELS.length);
  });
});
