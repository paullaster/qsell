'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Reads from the server after the screen is on the page, never while it is first drawn (a server function may not be called then).
 * `value` is null until the first answer. `reload` asks again; an answer that arrives after the screen has moved on is dropped.
 * The read runs again when `key` changes.
 */
export function useServerRead<T>(read: () => Promise<T>, key: string): { value: T | null; reload: () => void } {
  const [value, setValue] = useState<T | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    void read().then((v) => {
      if (live) setValue(v);
    });
    return () => {
      live = false;
    };
    // `read` is a new function on every render; the key says when the answer should change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { value, reload };
}
