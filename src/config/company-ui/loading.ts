/** What the company chooses about waiting: when the loaders appear and whether they appear at all. */
export interface LoadingSettings {
  /** A wait shorter than this shows nothing, so quick actions do not flash. */
  delayMs: number;
  /** Once a loader is on screen it stays at least this long, so it does not flicker. */
  minVisibleMs: number;
  /** The thin bar at the top of the screen while a page opens. */
  topBar: boolean;
  /** The veil with a spinner and a few words over work that blocks the screen. */
  screenLoader: boolean;
}

export const LOADING_LIMITS = {
  delayMs: { min: 0, max: 2000 },
  minVisibleMs: { min: 0, max: 3000 },
} as const;

export const DEFAULT_LOADING_SETTINGS: LoadingSettings = { delayMs: 200, minVisibleMs: 400, topBar: true, screenLoader: true };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function within(value: unknown, range: { min: number; max: number }, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(range.max, Math.max(range.min, Math.round(value))) : fallback;
}

/** Never throws: anything missing or damaged falls back to its default. */
export function resolveLoadingSettings(raw: unknown): LoadingSettings {
  const d = DEFAULT_LOADING_SETTINGS;
  const source = isRecord(raw) ? raw : {};
  return {
    delayMs: within(source.delayMs, LOADING_LIMITS.delayMs, d.delayMs),
    minVisibleMs: within(source.minVisibleMs, LOADING_LIMITS.minVisibleMs, d.minVisibleMs),
    topBar: typeof source.topBar === 'boolean' ? source.topBar : d.topBar,
    screenLoader: typeof source.screenLoader === 'boolean' ? source.screenLoader : d.screenLoader,
  };
}
