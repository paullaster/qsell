/**
 * Rep commission (docs/architecture/van-sales.md §8), apart from the database: the rule a rep is paid by, what one closed day earns, and the
 * statement of a rep's days. Pure: the day's figures and the rules are passed in.
 */
import { moneyWords } from '@/lib/money-words';
import { isRecord } from '@/lib/values';

export const COMMISSION_METHODS = ['percent', 'per_unit'] as const;
export type CommissionMethod = (typeof COMMISSION_METHODS)[number];
export const METHOD_WORDS: Record<CommissionMethod, string> = {
  percent: 'A percent of what the rep sold',
  per_unit: 'An amount for each unit the rep sold',
};

export const COMMISSION_STATUSES = ['earned', 'approved', 'paid', 'set_aside'] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];
export const STATUS_WORDS: Record<CommissionStatus, string> = { earned: 'Earned', approved: 'Approved', paid: 'Paid', set_aside: 'Set aside' };

export const MAX_RATE_AMOUNT = 1_000_000;

/** How one rep, or every rep without a rule of their own, is paid. */
export interface CommissionRule {
  /** The rep it is for; none means every rep who has no rule of their own. */
  repId: string | null;
  method: CommissionMethod;
  /** Percent (0 to 100) or KES per unit. */
  rate: number;
  /** A flat bonus (KES) for a day with a strike rate at or above this percent; both given or neither. */
  bonusStrikeRate: number | null;
  bonusAmount: number | null;
}

/** What a closed day brought, from the day's own records. */
export interface CommissionFacts {
  /** Sold on the van and ordered, less what was taken back; never below nothing. */
  sales: number;
  units: number;
  visitsMade: number;
  visitsWithSale: number;
}

export interface Earned {
  base: number;
  bonus: number;
  amount: number;
  /** Visits with a sale or an order, of visits made, in percent to two places; none when no visit was made. */
  strikeRate: number | null;
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** The strike rate of a day in percent, to two places. */
export const strikeRateOf = (made: number, sold: number): number | null => (made > 0 ? round2((sold / made) * 100) : null);

/** What a closed day earns under a rule. */
export function earnedOn(rule: CommissionRule, facts: CommissionFacts): Earned {
  const base = round2(rule.method === 'percent' ? (Math.max(0, facts.sales) * rule.rate) / 100 : Math.max(0, facts.units) * rule.rate);
  const strikeRate = strikeRateOf(facts.visitsMade, facts.visitsWithSale);
  const hit = rule.bonusStrikeRate !== null && rule.bonusAmount !== null && strikeRate !== null && strikeRate >= rule.bonusStrikeRate;
  const bonus = hit && rule.bonusAmount !== null ? round2(rule.bonusAmount) : 0;
  return { base, bonus, amount: round2(base + bonus), strikeRate };
}

/** The rule that applies to a rep: their own, else the one for everyone, else none. */
export function ruleFor(rules: readonly CommissionRule[], repId: string): CommissionRule | null {
  return rules.find((r) => r.repId === repId) ?? rules.find((r) => r.repId === null) ?? null;
}

export type RuleRead = { ok: true; rule: CommissionRule } | { ok: false; error: string };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads a rule a person sent, refusing anything unusable in words. The rep is checked by the server, not here. */
export function readRule(raw: unknown): RuleRead {
  if (!isRecord(raw)) return { ok: false, error: 'The rule could not be read.' };
  const method = raw.method;
  if (method !== 'percent' && method !== 'per_unit') return { ok: false, error: 'Choose how the commission is worked out.' };
  const rate = raw.rate;
  if (!finite(rate) || rate < 0 || rate > MAX_RATE_AMOUNT) return { ok: false, error: method === 'percent' ? 'Give the percent as a number from 0 to 100.' : 'Give the amount for each unit as a number from 0 up.' };
  if (method === 'percent' && rate > 100) return { ok: false, error: 'Give the percent as a number from 0 to 100.' };
  const strike = raw.bonusStrikeRate ?? null;
  const amount = raw.bonusAmount ?? null;
  if ((strike === null) !== (amount === null)) return { ok: false, error: 'Give both the strike rate and the bonus, or neither.' };
  if (strike !== null && amount !== null) {
    if (!finite(strike) || strike <= 0 || strike > 100) return { ok: false, error: 'Give the strike rate for the bonus as a percent above 0 and up to 100.' };
    if (!finite(amount) || amount <= 0 || amount > MAX_RATE_AMOUNT) return { ok: false, error: 'Give the bonus as an amount above 0.' };
  }
  const repId = raw.repId === undefined || raw.repId === null || raw.repId === '' ? null : raw.repId;
  if (repId !== null && typeof repId !== 'string') return { ok: false, error: 'Choose the rep the rule is for.' };
  return {
    ok: true,
    rule: {
      repId,
      method,
      rate: Math.round(rate * 10_000) / 10_000,
      bonusStrikeRate: typeof strike === 'number' ? round2(strike) : null,
      bonusAmount: typeof amount === 'number' ? round2(amount) : null,
    },
  };
}

/** The rule in a sentence, for the list of rules and the statement. */
export function ruleWords(rule: CommissionRule, currency: string | null): string {
  const base = rule.method === 'percent' ? `${String(rule.rate)}% of sales` : `${moneyWords(rule.rate, currency)} for each unit sold`;
  if (rule.bonusStrikeRate === null || rule.bonusAmount === null) return base;
  return `${base}, and ${moneyWords(rule.bonusAmount, currency)} on a day with a strike rate of ${String(rule.bonusStrikeRate)}% or more`;
}

/** One line of a statement, as read from a stored commission. */
export interface StatementLine {
  id: string;
  repId: string;
  repName: string;
  dayDate: string;
  amount: number;
  status: CommissionStatus;
}

export interface StatementTotal {
  repId: string;
  repName: string;
  days: number;
  earned: number;
  approved: number;
  paid: number;
}

/** What each rep has earned, is waiting to be paid and has been paid; set-aside days count for nothing. Reps are listed by name. */
export function statementTotals(lines: readonly StatementLine[]): StatementTotal[] {
  const by = new Map<string, StatementTotal>();
  for (const l of lines) {
    if (l.status === 'set_aside') continue;
    const t = by.get(l.repId) ?? { repId: l.repId, repName: l.repName, days: 0, earned: 0, approved: 0, paid: 0 };
    t.days += 1;
    if (l.status === 'earned') t.earned = round2(t.earned + l.amount);
    else if (l.status === 'approved') t.approved = round2(t.approved + l.amount);
    else t.paid = round2(t.paid + l.amount);
    by.set(l.repId, t);
  }
  return [...by.values()].sort((a, b) => a.repName.localeCompare(b.repName));
}

/** The longest stretch worked out in one go. */
export const MAX_WORK_DAYS = 93;

/** What is wrong with a period to work commission out for, in words; null when it is fine. */
export function workPeriodProblem(from: string, to: string): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(from) || !iso.test(to)) return 'Give the first and last day.';
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 'Give the first and last day.';
  if (b < a) return 'The last day is before the first day.';
  if ((b - a) / 86_400_000 + 1 > MAX_WORK_DAYS) return `Work out commission for up to ${String(MAX_WORK_DAYS)} days at a time.`;
  return null;
}

/** A person may mark commission paid only once it is approved, and approve only what is earned. */
export const NEXT_STEP: Record<'approve' | 'pay', CommissionStatus> = { approve: 'earned', pay: 'approved' };

export const MAX_STEP_LINES = 500;

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** What working commission out did, in a sentence or two. */
export function workWords(r: { worked: number; amount: number; withoutRule: number; alreadyDone: number; truncated: boolean }, currency: string | null): string {
  const parts: string[] = [];
  parts.push(r.worked === 0 ? 'Nothing new to work out.' : `Worked out ${plural(r.worked, 'day', 'days')}, ${moneyWords(r.amount, currency)} in all.`);
  if (r.withoutRule > 0) parts.push(`${plural(r.withoutRule, 'day has', 'days have')} no rule to pay by yet, so ${r.withoutRule === 1 ? 'it was' : 'they were'} left.`);
  if (r.truncated) parts.push('The period had more days than one run reads. Run the rest with a shorter period.');
  return parts.join(' ');
}
