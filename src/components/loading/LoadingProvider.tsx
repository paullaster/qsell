'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCompanyUiConfig } from '@/components/company/CompanyUiConfigProvider';
import { decideVeil } from '@/lib/loading/veil';
import { Spinner } from './Spinner';

interface Entry {
  id: number;
  words: string;
}

export interface LoadingApi {
  /** Says that something is running. Returns the function to call when it has ended. Quick work shows nothing. */
  begin: (words?: string) => () => void;
}

const LoadingContext = createContext<LoadingApi | null>(null);

export function useLoading(): LoadingApi {
  const api = useContext(LoadingContext);
  if (api === null) throw new Error('useLoading must be used inside <LoadingProvider>.');
  return api;
}

/** Mounted once, at the root: the veil that covers work the person has to wait for. */
export function LoadingProvider({ children }: { children: ReactNode }) {
  const settings = useCompanyUiConfig().loading;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [visible, setVisible] = useState(false);
  // Kept after the work ends, so the words do not change while the veil stays its minimum time.
  const [lastWords, setLastWords] = useState('Working…');
  const counter = useRef(0);
  const since = useRef<number | null>(null);
  const shownAt = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { delayMs, minVisibleMs, screenLoader } = settings;

  const begin = useCallback(
    (words = 'Working…') => {
      if (!screenLoader) return () => undefined;
      counter.current += 1;
      const id = counter.current;
      setEntries((current) => [...current, { id, words }]);
      setLastWords(words);
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        setEntries((current) => current.filter((entry) => entry.id !== id));
      };
    },
    [screenLoader],
  );

  // The decision itself is `decideVeil`; this only keeps the clock and asks again when it says to.
  useEffect(() => {
    const evaluate = () => {
      const now = Date.now();
      const decision = decideVeil({ busy: entries.length, since: since.current, shownAt: shownAt.current, now, delayMs, minVisibleMs });
      if (decision.visible && shownAt.current === null) shownAt.current = now;
      if (!decision.visible) shownAt.current = null;
      if (entries.length === 0) since.current = null;
      setVisible(decision.visible);
      if (decision.recheckInMs !== null) timer.current = setTimeout(evaluate, decision.recheckInMs);
    };
    if (entries.length > 0 && since.current === null) since.current = Date.now();
    evaluate();
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [entries, delayMs, minVisibleMs]);

  const api = useMemo<LoadingApi>(() => ({ begin }), [begin]);
  const words = entries.at(-1)?.words ?? lastWords;
  return (
    <LoadingContext.Provider value={api}>
      {children}
      {visible ? (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-backdrop/40 backdrop-blur-[1px]" aria-busy="true">
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-raised px-5 py-4 text-fg shadow-2xl" data-feedback="off">
            <Spinner className="h-5 w-5 text-indigo-500" />
            <p role="status" aria-live="polite" className="text-sm font-medium">
              {words}
            </p>
          </div>
        </div>
      ) : null}
    </LoadingContext.Provider>
  );
}
