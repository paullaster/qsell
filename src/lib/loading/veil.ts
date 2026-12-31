/**
 * When a loader should show, as a pure function of the clock, so the rule can be tested without a browser:
 * nothing until the wait has lasted `delayMs`, then on screen for at least `minVisibleMs`.
 * Returns what to do now: the state to be in and how long to wait before asking again (null when there is nothing to wait for).
 */
export interface VeilInput {
  /** How many pieces of work are running. */
  busy: number;
  /** When the current wait began, or null when idle. */
  since: number | null;
  /** When the loader went on screen, or null when it is not. */
  shownAt: number | null;
  now: number;
  delayMs: number;
  minVisibleMs: number;
}

export interface VeilDecision {
  visible: boolean;
  recheckInMs: number | null;
}

export function decideVeil(i: VeilInput): VeilDecision {
  if (i.shownAt !== null) {
    if (i.busy > 0) return { visible: true, recheckInMs: null };
    const left = i.shownAt + i.minVisibleMs - i.now;
    return left > 0 ? { visible: true, recheckInMs: left } : { visible: false, recheckInMs: null };
  }
  if (i.busy === 0 || i.since === null) return { visible: false, recheckInMs: null };
  const wait = i.since + i.delayMs - i.now;
  return wait > 0 ? { visible: false, recheckInMs: wait } : { visible: true, recheckInMs: null };
}
