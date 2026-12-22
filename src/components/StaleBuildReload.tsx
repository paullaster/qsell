'use client';

import { useEffect } from 'react';
import { isStaleBuildError, shouldReload } from '@/lib/stale-build';

const KEY = 'stale-build-reload-at';

/** Reloads once when the page was built for an older release, so the person gets the current one. */
export function useStaleBuildReload(error: Error): boolean {
  const stale = isStaleBuildError(error);
  useEffect(() => {
    if (!stale) return;
    const last = window.sessionStorage.getItem(KEY);
    const now = Date.now();
    if (shouldReload(last === null ? null : Number(last), now)) {
      window.sessionStorage.setItem(KEY, String(now));
      window.location.reload();
    }
  }, [stale]);
  return stale;
}
