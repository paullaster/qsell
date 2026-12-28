/**
 * Service levels, pure: working-time arithmetic over a company's calendar, the state of a clock, which policy applies to a case, and how
 * calendar, policy, target and escalation requests are read. Time is passed in, never read, so every rule here is testable.
 */
import { isUuid, type Checked } from '@/lib/crm';

export interface CalendarShape {
  alwaysOpen: boolean;
  hours: readonly { weekday: number; from: number; to: number }[];
  /** Days with no working time, `YYYY-MM-DD`. */
  holidays: readonly string[];
}

const DAY_MS = 86_400_000;
const MAX_DAYS = 800;

interface Local {
  y: number;
  m: number;
  d: number;
}

const FORMATS = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let f = FORMATS.get(tz);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    FORMATS.set(tz, f);
  }
  return f;
}

/** The clock time in a zone at an instant, as a number of milliseconds since the epoch if that clock time were UTC. */
function wallClockMs(ms: number, tz: string): number {
  const p = Object.fromEntries(format(tz).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year ?? 1970, (p.month ?? 1) - 1, p.day ?? 1, p.hour ?? 0, p.minute ?? 0, p.second ?? 0);
}

/** How far the zone is ahead of UTC at an instant. */
const offsetMs = (ms: number, tz: string): number => wallClockMs(Math.floor(ms / 1000) * 1000, tz) - Math.floor(ms / 1000) * 1000;

/** The instant a calendar day begins in the zone. */
function localMidnight({ y, m, d }: Local, tz: string): number {
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - offsetMs(guess, tz);
  return guess - offsetMs(first, tz);
}

const localDay = (ms: number, tz: string): Local => {
  const w = new Date(wallClockMs(ms, tz));
  return { y: w.getUTCFullYear(), m: w.getUTCMonth() + 1, d: w.getUTCDate() };
};
const nextDay = ({ y, m, d }: Local): Local => {
  const n = new Date(Date.UTC(y, m - 1, d) + DAY_MS);
  return { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() };
};
const isoDay = ({ y, m, d }: Local): string => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const weekdayOf = ({ y, m, d }: Local): number => ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;

/** The working windows of one calendar day as instants, or none on a holiday or a day with no hours. */
function windows(cal: CalendarShape, day: Local, tz: string): [number, number][] {
  if (cal.holidays.includes(isoDay(day))) return [];
  const mid = localMidnight(day, tz);
  const wd = weekdayOf(day);
  return cal.hours
    .filter((h) => h.weekday === wd)
    .sort((a, b) => a.from - b.from)
    .map((h): [number, number] => [mid + h.from * 60_000, mid + h.to * 60_000]);
}

/** Working seconds between two instants under a calendar. A 24-hour calendar counts every second. */
export function businessSecondsBetween(cal: CalendarShape, fromMs: number, toMs: number, tz: string): number {
  if (toMs <= fromMs) return 0;
  if (cal.alwaysOpen) return Math.floor((toMs - fromMs) / 1000);
  let total = 0;
  let day = localDay(fromMs, tz);
  const last = isoDay(localDay(toMs, tz));
  for (let i = 0; i < MAX_DAYS; i += 1) {
    for (const [a, b] of windows(cal, day, tz)) {
      const lo = Math.max(a, fromMs);
      const hi = Math.min(b, toMs);
      if (hi > lo) total += (hi - lo) / 1000;
    }
    if (isoDay(day) >= last) break;
    day = nextDay(day);
  }
  return Math.floor(total);
}

/** The instant by which `seconds` of working time have passed from `fromMs`, or null when the calendar has no working time within about two years. */
export function addBusinessSeconds(cal: CalendarShape, fromMs: number, seconds: number, tz: string): number | null {
  if (cal.alwaysOpen) return fromMs + seconds * 1000;
  let remaining = seconds;
  let day = localDay(fromMs, tz);
  for (let i = 0; i < MAX_DAYS; i += 1) {
    for (const [a, b] of windows(cal, day, tz)) {
      const start = Math.max(a, fromMs);
      if (start >= b) continue;
      const available = (b - start) / 1000;
      if (remaining <= available) return start + remaining * 1000;
      remaining -= available;
    }
    day = nextDay(day);
  }
  return null;
}

export type ClockState = 'running' | 'paused' | 'met';
export type ClockLook = 'met' | 'met_late' | 'breached' | 'warned' | 'paused' | 'ok';

export interface ClockShape {
  state: ClockState;
  elapsedSeconds: number;
  runStartedAt: Date | null;
  targetSeconds: number;
  warnPercent: number | null;
  metElapsedSeconds: number | null;
}

export interface ClockReading {
  elapsedSeconds: number;
  percent: number;
  look: ClockLook;
  /** When it falls due if it keeps running, in working time; empty while paused, ended, or when the calendar has no working time. */
  dueAt: Date | null;
}

/** Where a clock stands now. */
export function readClock(c: ClockShape, now: Date, cal: CalendarShape, tz: string): ClockReading {
  if (c.state === 'met') {
    const took = c.metElapsedSeconds ?? c.elapsedSeconds;
    return { elapsedSeconds: took, percent: Math.floor((took * 100) / c.targetSeconds), look: took > c.targetSeconds ? 'met_late' : 'met', dueAt: null };
  }
  const running = c.state === 'running' && c.runStartedAt !== null;
  const elapsed = c.elapsedSeconds + (running && c.runStartedAt !== null ? businessSecondsBetween(cal, c.runStartedAt.getTime(), now.getTime(), tz) : 0);
  const percent = Math.floor((elapsed * 100) / c.targetSeconds);
  let look: ClockLook = 'ok';
  if (elapsed >= c.targetSeconds) look = 'breached';
  else if (c.state === 'paused') look = 'paused';
  else if (c.warnPercent !== null && percent >= c.warnPercent) look = 'warned';
  const due = running && elapsed < c.targetSeconds ? addBusinessSeconds(cal, now.getTime(), c.targetSeconds - elapsed, tz) : null;
  return { elapsedSeconds: elapsed, percent, look, dueAt: due === null ? null : new Date(due) };
}

export interface PolicyShape {
  id: string;
  priorityId: string | null;
  typeId: string | null;
  rank: number;
  isActive: boolean;
}

/** The policy that applies to a case: every criterion it names must be the case's; naming more criteria wins, then the lower rank. */
export function matchPolicy<P extends PolicyShape>(policies: readonly P[], c: { priorityId: string; typeId: string }): P | null {
  const fits = policies.filter((p) => p.isActive && (p.priorityId === null || p.priorityId === c.priorityId) && (p.typeId === null || p.typeId === c.typeId));
  const named = (p: PolicyShape): number => (p.priorityId === null ? 0 : 1) + (p.typeId === null ? 0 : 1);
  fits.sort((a, b) => {
    if (named(a) !== named(b)) return named(b) - named(a);
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.id.localeCompare(b.id);
  });
  return fits[0] ?? null;
}

// ── Reading requests ──────────────────────────────────────────────────────

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const minuteOf = (v: string): number | null => {
  if (v === '24:00') return 1440;
  const m = TIME.exec(v);
  return m === null ? null : Number(m[1]) * 60 + Number(m[2]);
};

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const SLA_KINDS = { first_response: 'First reply to the customer', resolution: 'Resolution' } as const;
export type SlaKind = keyof typeof SLA_KINDS;
export const isSlaKind = (v: unknown): v is SlaKind => typeof v === 'string' && Object.hasOwn(SLA_KINDS, v);
export const ESCALATION_ACTIONS = { flag: 'Mark the case as escalated', raise_priority: 'Raise the priority', move_queue: 'Hand to another queue' } as const;
export type EscalationAction = keyof typeof ESCALATION_ACTIONS;
export const isEscalationAction = (v: unknown): v is EscalationAction => typeof v === 'string' && Object.hasOwn(ESCALATION_ACTIONS, v);

export function readCalendarName(raw: unknown): Checked<string> {
  const name = text(raw, 60).replace(/\s+/g, ' ');
  return name === '' ? { ok: false, error: 'Enter a name for the calendar.' } : { ok: true, value: name };
}

/** Weekly hours as typed: a list of `{ weekday 1-7, from 'HH:MM', to 'HH:MM' }`. Windows on one day may not overlap. */
export function readHours(raw: unknown): Checked<{ weekday: number; from: number; to: number }[]> {
  if (!Array.isArray(raw)) return { ok: false, error: 'The hours could not be read.' };
  if (raw.length > 70) return { ok: false, error: 'That is more working windows than a week holds.' };
  const out: { weekday: number; from: number; to: number }[] = [];
  for (const entry of raw) {
    const e = obj(entry);
    const weekday = Number(e.weekday);
    const from = minuteOf(text(e.from, 5));
    const to = minuteOf(text(e.to, 5));
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return { ok: false, error: 'A working window names a weekday.' };
    if (from === null || to === null) return { ok: false, error: 'Write times as 08:00 and 17:00.' };
    if (from >= to) return { ok: false, error: `${WEEKDAYS[weekday - 1] ?? 'A day'}: a window must end after it starts.` };
    out.push({ weekday, from, to });
  }
  for (let wd = 1; wd <= 7; wd += 1) {
    const day = out.filter((h) => h.weekday === wd).sort((a, b) => a.from - b.from);
    for (let i = 1; i < day.length; i += 1) if ((day[i]?.from ?? 0) < (day[i - 1]?.to ?? 0)) return { ok: false, error: `${WEEKDAYS[wd - 1] ?? 'A day'}: two working windows overlap.` };
  }
  return { ok: true, value: out };
}

export function readHoliday(raw: unknown): Checked<{ day: string; name: string }> {
  const i = obj(raw);
  const day = text(i.day, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return { ok: false, error: 'The holiday is not a real date.' };
  const name = text(i.name, 80);
  return name === '' ? { ok: false, error: 'Name the holiday.' } : { ok: true, value: { day, name } };
}

export function readPolicy(raw: unknown): Checked<{ name: string; calendarId: string; priorityId: string | null; typeId: string | null; rank: number }> {
  const i = obj(raw);
  const name = text(i.name, 80);
  if (name === '') return { ok: false, error: 'Name the policy.' };
  if (!isUuid(i.calendarId)) return { ok: false, error: 'Choose the calendar its times are counted in.' };
  const optional = (v: unknown): string | null | false => {
    if (v === undefined || v === null || v === '') return null;
    return isUuid(v) ? v : false;
  };
  const priority = optional(i.priorityId);
  const type = optional(i.typeId);
  if (priority === false || type === false) return { ok: false, error: 'That priority or case type could not be found.' };
  const rank = i.rank === undefined || i.rank === '' ? 100 : Number(i.rank);
  if (!Number.isInteger(rank) || rank < 1 || rank > 9999) return { ok: false, error: 'The order is a whole number from 1 to 9999; the lower number is tried first.' };
  return { ok: true, value: { name, calendarId: i.calendarId, priorityId: priority, typeId: type, rank } };
}

export function readTarget(raw: unknown): Checked<{ kind: SlaKind; minutes: number; warnPercent: number | null }> {
  const i = obj(raw);
  if (!isSlaKind(i.kind)) return { ok: false, error: 'Choose which time this is.' };
  const minutes = typeof i.minutes === 'number' ? i.minutes : Number(text(i.minutes, 8));
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 525_600) return { ok: false, error: 'The time is a whole number of working minutes, 1 or more.' };
  let warn: number | null = null;
  const warnText = typeof i.warnPercent === 'number' ? String(i.warnPercent) : text(i.warnPercent, 3);
  if (warnText !== '') {
    warn = Number(warnText);
    if (!Number.isInteger(warn) || warn < 1 || warn > 99) return { ok: false, error: 'The warning share is a whole number from 1 to 99, or empty for no warning.' };
  }
  return { ok: true, value: { kind: i.kind, minutes, warnPercent: warn } };
}

export function readEscalation(raw: unknown): Checked<{ kind: SlaKind; atPercent: number; action: EscalationAction; priorityId: string | null; queueId: string | null }> {
  const i = obj(raw);
  if (!isSlaKind(i.kind)) return { ok: false, error: 'Choose which time this is for.' };
  const at = Number(text(typeof i.atPercent === 'number' ? String(i.atPercent) : i.atPercent, 5));
  if (!Number.isInteger(at) || at < 100 || at > 1000) return { ok: false, error: 'An escalation happens at 100 or more of the time: 100 is when it is up.' };
  if (!isEscalationAction(i.action)) return { ok: false, error: 'Choose what happens.' };
  if (i.action === 'raise_priority') return isUuid(i.priorityId) ? { ok: true, value: { kind: i.kind, atPercent: at, action: i.action, priorityId: i.priorityId, queueId: null } } : { ok: false, error: 'Choose the priority to raise to.' };
  if (i.action === 'move_queue') return isUuid(i.queueId) ? { ok: true, value: { kind: i.kind, atPercent: at, action: i.action, priorityId: null, queueId: i.queueId } } : { ok: false, error: 'Choose the queue to hand the case to.' };
  return { ok: true, value: { kind: i.kind, atPercent: at, action: i.action, priorityId: null, queueId: null } };
}

/** The instant a clock time on a calendar day falls at in a time zone (`day` is `YYYY-MM-DD`, `minute` minutes from midnight). */
export function zonedInstant(day: string, minute: number, tz: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return localMidnight({ y: y ?? 1970, m: m ?? 1, d: d ?? 1 }, tz) + minute * 60_000;
}

export const toTime = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
