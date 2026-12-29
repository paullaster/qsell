/** The five kinds of message the shop and the console can tell a person. */
export const FEEDBACK_KINDS = ['success', 'info', 'warning', 'error', 'fatal'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_POSITIONS = ['bottom-right', 'bottom-left', 'bottom-center', 'top-right', 'top-left', 'top-center'] as const;
export type FeedbackPosition = (typeof FEEDBACK_POSITIONS)[number];

export const FEEDBACK_DENSITIES = ['comfortable', 'compact'] as const;
export type FeedbackDensity = (typeof FEEDBACK_DENSITIES)[number];

/** Kinds that leave by themselves. A fatal failure is a dialog and never leaves by itself. */
export type TimedKind = Exclude<FeedbackKind, 'fatal'>;

/** What the company chooses about messages. A duration of 0 means the message stays until the person closes it. */
export interface FeedbackSettings {
  position: FeedbackPosition;
  density: FeedbackDensity;
  /** How many messages are on screen at once; the rest wait their turn. */
  maxVisible: number;
  durationMs: Record<TimedKind, number>;
  sound: boolean;
  vibrate: boolean;
  /** How many past messages the history keeps. */
  historySize: number;
}

export const FEEDBACK_LIMITS = {
  maxVisible: { min: 1, max: 6 },
  durationMs: { min: 1500, max: 60_000 },
  historySize: { min: 10, max: 200 },
} as const;

/** Success and information leave by themselves, a warning waits longer, an error waits to be closed. */
export const DEFAULT_FEEDBACK_SETTINGS: FeedbackSettings = {
  position: 'bottom-right',
  density: 'comfortable',
  maxVisible: 4,
  durationMs: { success: 4000, info: 5000, warning: 9000, error: 0 },
  sound: false,
  vibrate: false,
  historySize: 50,
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function oneOf<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function whole(value: unknown, range: { min: number; max: number }, fallback: number): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(n) ? Math.min(range.max, Math.max(range.min, Math.round(n))) : fallback;
}

function duration(value: unknown, fallback: number): number {
  if (value === 0) return 0;
  return whole(value, FEEDBACK_LIMITS.durationMs, fallback);
}

/** Never throws: a missing or damaged setting falls back to its default, field by field. */
export function resolveFeedbackSettings(raw: unknown): FeedbackSettings {
  const d = DEFAULT_FEEDBACK_SETTINGS;
  const source = isRecord(raw) ? raw : {};
  const times = isRecord(source.durationMs) ? source.durationMs : {};
  return {
    position: oneOf(FEEDBACK_POSITIONS, source.position, d.position),
    density: oneOf(FEEDBACK_DENSITIES, source.density, d.density),
    maxVisible: whole(source.maxVisible, FEEDBACK_LIMITS.maxVisible, d.maxVisible),
    durationMs: {
      success: duration(times.success, d.durationMs.success),
      info: duration(times.info, d.durationMs.info),
      warning: duration(times.warning, d.durationMs.warning),
      error: duration(times.error, d.durationMs.error),
    },
    sound: typeof source.sound === 'boolean' ? source.sound : d.sound,
    vibrate: typeof source.vibrate === 'boolean' ? source.vibrate : d.vibrate,
    historySize: whole(source.historySize, FEEDBACK_LIMITS.historySize, d.historySize),
  };
}
