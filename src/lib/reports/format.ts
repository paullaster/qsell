/**
 * How numbers, money, percentages and dates are written in reports. One place, so a figure looks the same on the
 * overview, in a table, in a chart label, in an export and in an email.
 *
 * The locale is a parameter (default: Kenya's English) and the time zone is always passed in, never read from the
 * browser: the same report must read the same on every machine. The functions are pure.
 */

export const DEFAULT_LOCALE = 'en-GB';

export function formatMoney(
  amount: number,
  currency: string,
  locale: string = DEFAULT_LOCALE,
): string {
  const whole = Number.isInteger(amount) || Math.abs(amount) >= 1000;
  return `${currency} ${amount.toLocaleString(locale, {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

/** Short form for tiles and axes (KES 15.3K, KES 1.2M); the full amount belongs in a title or an aria-label. */
export function formatMoneyShort(
  amount: number,
  currency: string,
  locale: string = DEFAULT_LOCALE,
): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000)
    return `${currency} ${(amount / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 10_000) return `${currency} ${(amount / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
  return formatMoney(amount, currency, locale);
}

// The suffixes are written here, not taken from the machine's locale data: newer locale data writes a lower-case k for thousands
// in some English locales, and a chart axis must read the same on every server.
const COMPACT_STEPS: ReadonlyArray<readonly [number, string]> = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

export function formatCompact(amount: number, locale: string = DEFAULT_LOCALE): string {
  const digits = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const abs = Math.abs(amount);
  for (const [index, [size, suffix]] of COMPACT_STEPS.entries()) {
    if (abs < size) continue;
    const scaled = Math.round((abs / size) * 10) / 10;
    // 999,999 rounds up to a thousand thousands, which is a million.
    const larger = COMPACT_STEPS[index - 1];
    if (scaled >= 1000 && larger !== undefined) return formatCompact(Math.sign(amount) * larger[0], locale);
    return `${digits.format(Math.sign(amount) * scaled)}${suffix}`;
  }
  return digits.format(amount);
}

export function formatCount(n: number, locale: string = DEFAULT_LOCALE): string {
  return n.toLocaleString(locale);
}

/** "12.4%" (digits default to one, trailing zero kept so a column lines up). */
export function formatPercent(value: number, digits = 1, locale: string = DEFAULT_LOCALE): string {
  return `${value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export type Direction = 'up' | 'down' | 'flat';

export interface Delta {
  direction: Direction;
  /** Absolute percentage, already rounded the way it is shown; null when there is nothing to compare with. */
  percent: number | null;
}

/**
 * The change between two figures as a direction and a percentage. A zero or missing base gives `percent: null`
 * ("nothing to compare with") instead of a nonsense infinity; equal figures are `flat`.
 */
export function deltaOf(current: number, previous: number): Delta {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) {
    if (current === previous) return { direction: 'flat', percent: null };
    return { direction: current > previous ? 'up' : 'down', percent: null };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (pct === 0) return { direction: 'flat', percent: 0 };
  return { direction: pct > 0 ? 'up' : 'down', percent: Math.abs(pct) };
}

/** Sign for a variance, written with the real minus sign so it cannot be mistaken for a hyphen; empty for zero. */
export function signOf(value: number): '+' | '−' | '' {
  if (value > 0) return '+';
  if (value < 0) return '−';
  return '';
}

/** "15 Oct 2026" from a YYYY-MM-DD local date, without any time-zone shifting. */
export function formatLocalDate(ymd: string, locale: string = DEFAULT_LOCALE): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatDateRange(
  fromDate: string,
  toDate: string,
  locale: string = DEFAULT_LOCALE,
): string {
  return fromDate === toDate
    ? formatLocalDate(fromDate, locale)
    : `${formatLocalDate(fromDate, locale)} – ${formatLocalDate(toDate, locale)}`;
}

/** "15 Oct, 14:05" for an instant, in the business time zone given. */
export function formatInstant(
  iso: string,
  timeZone: string,
  locale: string = DEFAULT_LOCALE,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}
