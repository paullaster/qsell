'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { DayScreen } from '@/server/domains/van-sales/actions';
import { buttonClass, cardClass, primaryClass } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { prepareOfflineVan } from '@/lib/offline-van/ready';
import { getPack, waitingFor } from '@/lib/offline-van/store';

function prepareWords(busy: boolean, ready: boolean): string {
  if (busy) return 'Getting ready…';
  return ready ? 'Get ready again' : 'Get ready for no signal';
}

/** Getting the phone ready to keep working the day if the signal drops, and the way into the page that works with no signal. Only while the day is out and the company allows it. */
export function OfflinePanel({ screen }: { screen: DayScreen }) {
  const when = useWhen();
  const dayId = screen.detail.day.id;
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const alive = { current: true };
    void (async () => {
      try {
        const kept = await getPack(dayId);
        const left = await waitingFor(dayId);
        if (alive.current) {
          setSavedAt(kept?.savedAt ?? null);
          setWaiting(left);
        }
      } catch {
        // A browser that cannot keep data shows the panel as not ready.
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [dayId]);
  if (!screen.offlineEnabled || !screen.isRep || screen.detail.day.status !== 'out') return null;
  const prepare = async () => {
    setBusy(true);
    setProblem(null);
    const made = await prepareOfflineVan(dayId);
    setBusy(false);
    if (made.ok) setSavedAt(made.savedAt);
    else setProblem(made.error);
  };
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Working with no signal">
      <h2 className="text-base font-bold text-fg-strong">No signal</h2>
      {savedAt === null ? <p className="text-sm text-fg-muted">Get the phone ready while you have signal, so you can carry on selling if it drops.</p> : <p className="text-sm text-fg-muted" data-testid="van-ready">Ready for no signal, kept at {when(savedAt)}.</p>}
      {waiting === 0 ? null : <LiveRegion as="p" className="text-sm text-amber-700" kind="status" data-testid="van-waiting">{waiting} {waiting === 1 ? 'thing' : 'things'} written with no signal {waiting === 1 ? 'is' : 'are'} still on this phone. Open the page below to send {waiting === 1 ? 'it' : 'them'}.</LiveRegion>}
      <Tell kind="error" title={problem} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${savedAt === null ? primaryClass : buttonClass} min-h-11`} disabled={busy} onClick={() => void prepare()}>{prepareWords(busy, savedAt !== null)}</button>
        {savedAt === null && waiting === 0 ? null : <Link href={`/rep/offline?day=${dayId}`} className={`${buttonClass} min-h-11`}>Work with no signal</Link>}
      </div>
    </section>
  );
}
