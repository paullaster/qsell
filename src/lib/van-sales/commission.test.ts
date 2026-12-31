import { describe, expect, it } from 'vitest';
import { earnedOn, readRule, ruleFor, ruleWords, statementTotals, strikeRateOf, workPeriodProblem, workWords, type CommissionRule } from './commission';

const pct: CommissionRule = { repId: null, method: 'percent', rate: 2.5, bonusStrikeRate: null, bonusAmount: null };
const facts = { sales: 100_000, units: 400, visitsMade: 10, visitsWithSale: 8 };

describe('what a day earns', () => {
  it('takes a percent of the sales', () => {
    expect(earnedOn(pct, facts)).toEqual({ base: 2500, bonus: 0, amount: 2500, strikeRate: 80 });
  });
  it('pays an amount for each unit', () => {
    expect(earnedOn({ ...pct, method: 'per_unit', rate: 3.5 }, facts).amount).toBe(1400);
  });
  it('adds the bonus only when the strike rate is reached', () => {
    const bonus = { ...pct, bonusStrikeRate: 80, bonusAmount: 500 };
    expect(earnedOn(bonus, facts)).toMatchObject({ bonus: 500, amount: 3000 });
    expect(earnedOn(bonus, { ...facts, visitsWithSale: 7 })).toMatchObject({ bonus: 0, amount: 2500 });
  });
  it('gives no bonus when no visit was made, and nothing for a day that sold less than it took back', () => {
    const bonus = { ...pct, bonusStrikeRate: 1, bonusAmount: 500 };
    expect(earnedOn(bonus, { sales: -300, units: 0, visitsMade: 0, visitsWithSale: 0 })).toEqual({ base: 0, bonus: 0, amount: 0, strikeRate: null });
  });
  it('rounds to cents', () => {
    expect(earnedOn({ ...pct, rate: 3 }, { ...facts, sales: 333.33 }).amount).toBe(10);
    expect(strikeRateOf(3, 1)).toBe(33.33);
  });
});

describe('which rule a rep is paid by', () => {
  const own: CommissionRule = { ...pct, repId: 'r1', rate: 5 };
  it('prefers the rep\'s own rule, then the one for everyone, then none', () => {
    expect(ruleFor([pct, own], 'r1')).toBe(own);
    expect(ruleFor([pct, own], 'r2')).toBe(pct);
    expect(ruleFor([own], 'r2')).toBeNull();
  });
});

describe('reading a rule', () => {
  it('accepts a good rule and rounds the rate', () => {
    expect(readRule({ method: 'percent', rate: 2.123456, repId: 'r1' })).toEqual({ ok: true, rule: { repId: 'r1', method: 'percent', rate: 2.1235, bonusStrikeRate: null, bonusAmount: null } });
    expect(readRule({ method: 'per_unit', rate: 4, bonusStrikeRate: 75, bonusAmount: 300 })).toMatchObject({ ok: true, rule: { repId: null, bonusStrikeRate: 75, bonusAmount: 300 } });
  });
  it.each([
    [{ method: 'flat', rate: 1 }, 'how the commission'],
    [{ method: 'percent', rate: 101 }, 'percent'],
    [{ method: 'percent', rate: -1 }, 'percent'],
    [{ method: 'per_unit', rate: Number.NaN }, 'each unit'],
    [{ method: 'percent', rate: 2, bonusAmount: 100 }, 'both'],
    [{ method: 'percent', rate: 2, bonusStrikeRate: 0, bonusAmount: 100 }, 'strike rate'],
    [{ method: 'percent', rate: 2, bonusStrikeRate: 50, bonusAmount: 0 }, 'bonus'],
    [{ method: 'percent', rate: 2, repId: 5 }, 'rep'],
    ['nope', 'could not be read'],
  ])('refuses %j', (raw, words) => {
    const r = readRule(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(words);
  });
  it('says the rule in a sentence', () => {
    expect(ruleWords(pct, 'KES')).toBe('2.5% of sales');
    expect(ruleWords({ ...pct, method: 'per_unit', rate: 4, bonusStrikeRate: 80, bonusAmount: 500 }, 'KES')).toBe('KES 4.00 for each unit sold, and KES 500.00 on a day with a strike rate of 80% or more');
  });
});

describe('the statement', () => {
  const line = (id: string, repId: string, repName: string, amount: number, status: 'earned' | 'approved' | 'paid' | 'set_aside') => ({ id, repId, repName, dayDate: '2026-11-02', amount, status });
  it('totals each rep by stage, leaves out set-aside days and lists reps by name', () => {
    const t = statementTotals([line('1', 'b', 'Brian', 100.1, 'earned'), line('2', 'a', 'Amina', 50, 'approved'), line('3', 'a', 'Amina', 20.2, 'paid'), line('4', 'a', 'Amina', 999, 'set_aside'), line('5', 'b', 'Brian', 0.2, 'earned')]);
    expect(t).toEqual([
      { repId: 'a', repName: 'Amina', days: 2, earned: 0, approved: 50, paid: 20.2 },
      { repId: 'b', repName: 'Brian', days: 2, earned: 100.3, approved: 0, paid: 0 },
    ]);
  });
});

describe('the period', () => {
  it('accepts up to 93 days and says what is wrong otherwise', () => {
    expect(workPeriodProblem('2026-11-01', '2026-11-30')).toBeNull();
    expect(workPeriodProblem('2026-01-01', '2026-04-03')).toBeNull();
    expect(workPeriodProblem('2026-01-01', '2026-04-04')).toContain('93');
    expect(workPeriodProblem('2026-11-05', '2026-11-01')).toContain('before');
    expect(workPeriodProblem('', '2026-11-01')).toContain('first and last');
  });
});

describe('saying what was worked out', () => {
  it('says the count and the total, and what was left', () => {
    expect(workWords({ worked: 3, amount: 1234.5, withoutRule: 0, alreadyDone: 0, truncated: false }, 'KES')).toBe('Worked out 3 days, KES 1,234.50 in all.');
    expect(workWords({ worked: 1, amount: 10, withoutRule: 2, alreadyDone: 5, truncated: false }, 'KES')).toContain('2 days have no rule to pay by yet, so they were left.');
    expect(workWords({ worked: 0, amount: 0, withoutRule: 1, alreadyDone: 0, truncated: true }, 'KES')).toBe('Nothing new to work out. 1 day has no rule to pay by yet, so it was left. The period had more days than one run reads. Run the rest with a shorter period.');
  });
});
