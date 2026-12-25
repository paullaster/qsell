const STALE_PATTERN = /Failed to load chunk|ChunkLoadError|Loading chunk [^ ]+ failed|error loading dynamically imported module/i;

/** True when the error means this page was built for an older release than the server now runs. */
export function isStaleBuildError(error: { name?: string; message?: string }): boolean {
  return STALE_PATTERN.test(`${error.name ?? ''} ${error.message ?? ''}`);
}

/**
 * Whether to reload the page now. A reload is tried once per minute at most, so a chunk that is
 * really missing cannot send the page into a loop.
 */
export function shouldReload(lastReloadAt: number | null, now: number): boolean {
  return lastReloadAt === null || now - lastReloadAt > 60_000;
}
