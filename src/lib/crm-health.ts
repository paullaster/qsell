/**
 * How a customer is doing, as a short list of reasons a person can act on. Pure: the facts come from the server. No figure is ours; the one
 * measure that needs a number (days of quiet) is the company's own setting and is left out until it is set.
 */
export interface HealthFacts {
  openCases: number;
  /** Open cases with a service time that has run out. */
  casesPastTime: number;
  /** The customer's latest answer scored at or below the level the company set for an alert. */
  lowestRecentScore: boolean;
  overdueActivities: number;
  /** Whole days since the customer was last in touch or ordered; null when never. */
  daysSinceLastTouch: number | null;
  quietAfterDays: number | null;
}

export type HealthLevel = 'good' | 'watch' | 'at_risk';
export interface Health {
  level: HealthLevel;
  reasons: string[];
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

export function healthOf(f: HealthFacts): Health {
  const risks: string[] = [];
  const watch: string[] = [];
  if (f.casesPastTime > 0) risks.push(`${plural(f.casesPastTime, 'case is', 'cases are')} past its service time`);
  if (f.lowestRecentScore) risks.push('The last survey answer was a low score');
  if (f.openCases > f.casesPastTime) watch.push(`${plural(f.openCases - f.casesPastTime, 'case is', 'cases are')} open`);
  if (f.overdueActivities > 0) watch.push(`${plural(f.overdueActivities, 'follow-up is', 'follow-ups are')} overdue`);
  if (f.quietAfterDays !== null && f.daysSinceLastTouch !== null && f.daysSinceLastTouch >= f.quietAfterDays) watch.push(`Nothing from or for them in ${plural(f.daysSinceLastTouch, 'day', 'days')}`);
  if (f.quietAfterDays !== null && f.daysSinceLastTouch === null) watch.push('No order or contact yet');
  if (risks.length > 0) return { level: 'at_risk', reasons: [...risks, ...watch] };
  if (watch.length > 0) return { level: 'watch', reasons: watch };
  return { level: 'good', reasons: [] };
}

export const HEALTH_WORDS: Record<HealthLevel, string> = { good: 'Doing well', watch: 'Worth a look', at_risk: 'At risk' };
