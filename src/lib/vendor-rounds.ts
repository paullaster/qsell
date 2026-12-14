/** Words for the vendor application screens: how long a decision took, and what a portal role is called. */

export const PORTAL_ROLE_WORDS: Record<string, string> = {
  owner: 'Owner',
  finance: 'Finance',
  sales: 'Sales',
  readonly: 'Read only',
};

export const roleWords = (role: string): string => PORTAL_ROLE_WORDS[role] ?? role;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long it took from `from` to `to`, in the largest whole unit that says it plainly ("12 minutes", "3 hours", "4 days"). */
export function tookWords(from: string, to: string): string | null {
  const ms = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const unit = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
  if (ms < MINUTE) return 'under a minute';
  if (ms < HOUR) return unit(Math.floor(ms / MINUTE), 'minute');
  if (ms < DAY) return unit(Math.floor(ms / HOUR), 'hour');
  return unit(Math.floor(ms / DAY), 'day');
}

export const DECISION_WORDS = {
  pending: { text: 'Waiting for a decision', tone: 'amber' },
  approved: { text: 'Approved', tone: 'green' },
  revision_requested: { text: 'Sent back for changes', tone: 'sky' },
  rejected: { text: 'Refused', tone: 'red' },
} as const;

export interface PersonFacts {
  status: string;
  joined: boolean;
  deliveryStatus?: string | null;
  expired?: boolean;
}

/** Where a person with a vendor portal login stands, as marks a reader can scan: one main word, and what needs attention. */
export function personStanding(p: PersonFacts): { main: { text: string; tone: 'green' | 'sky' | 'amber' | 'gray' }; attention: string[] } {
  if (p.status === 'removed') return { main: { text: 'Removed', tone: 'gray' }, attention: [] };
  if (p.status === 'expired') return { main: { text: 'Invitation expired', tone: 'amber' }, attention: [] };
  if (p.joined) return { main: { text: 'Active', tone: 'green' }, attention: [] };
  const attention: string[] = [];
  if (p.deliveryStatus === 'failed') attention.push('The email did not arrive');
  if (p.expired === true) attention.push('The invitation has expired');
  return { main: { text: 'Invited, not joined', tone: 'sky' }, attention };
}

/** The first letters of a name, for the round mark beside it. */
export const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter((x) => x !== '');
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase();
};
