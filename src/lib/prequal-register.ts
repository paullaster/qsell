/**
 * The staff list of prequalification applications: the views a buyer works from, the order, and how long an application has waited.
 * Everything that arrives from the browser (a view, a sort, a date) is read here and anything unexpected falls back to the default.
 */
export const PREQUAL_VIEWS = [
  { id: 'waiting', label: 'Waiting' },
  { id: 'review', label: 'Being evaluated' },
  { id: 'approved', label: 'Qualified' },
  { id: 'expiring', label: 'Expiring soon' },
  { id: 'rejected', label: 'Refused' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'all', label: 'All' },
] as const;

export type PrequalView = (typeof PREQUAL_VIEWS)[number]['id'];

export const PREQUAL_SORTS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'longest', label: 'Longest waiting' },
] as const;

export type PrequalSort = (typeof PREQUAL_SORTS)[number]['id'];

/** Days before a qualification lapses that it counts as expiring soon. */
export const EXPIRING_DAYS = 60;

export const readView = (v: unknown): PrequalView => PREQUAL_VIEWS.find((x) => x.id === v)?.id ?? 'waiting';
export const readSort = (v: unknown): PrequalSort => PREQUAL_SORTS.find((x) => x.id === v)?.id ?? 'newest';

/** The statuses each view shows. "All" is every application a vendor has sent in, so drafts are left out. */
export const VIEW_STATUSES: Record<PrequalView, readonly string[]> = {
  waiting: ['submitted'],
  review: ['in_review'],
  approved: ['approved'],
  expiring: ['approved'],
  rejected: ['rejected'],
  suspended: ['suspended', 'revoked'],
  all: ['submitted', 'in_review', 'revision_requested', 'approved', 'rejected', 'withdrawn', 'expired', 'suspended', 'revoked'],
};

const DAY = 86_400_000;

/** Whole days from `from` to `asOf` (both ISO), never negative; null when there is no start. */
export const daysSince = (from: string | null, asOf: string): number | null => {
  if (from === null) return null;
  const ms = Date.parse(asOf) - Date.parse(from);
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / DAY)) : null;
};

/** Days until a date (YYYY-MM-DD) as at another; negative once it has passed. */
export const daysUntil = (date: string | null, asOf: string): number | null => {
  if (date === null) return null;
  const ms = Date.parse(date) - Date.parse(asOf.slice(0, 10));
  return Number.isFinite(ms) ? Math.round(ms / DAY) : null;
};

/** "3 days", "1 day", "today". */
export const dayWords = (n: number): string => (n === 0 ? 'today' : `${String(n)} ${n === 1 ? 'day' : 'days'}`);
