'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { useState } from 'react';
import { myTaskListsAction, takeTaskListAction } from '@/server/domains/stock/task-actions';
import { Chip, Message, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useServerRead } from '@/components/ui/useServerRead';
import { TASK_KIND_WORDS, type TaskKind } from '@/lib/bins-tasks';
import { kept } from './useWarehouse';

interface Row {
  id: string;
  number: string;
  kind: TaskKind;
  locationCode: string;
  open: number;
  total: number;
  priority: number;
  assigneeName: string | null;
}
interface Home {
  mine: Row[];
  open: Row[];
}
interface Loaded {
  home: Home | null;
  offline: boolean;
  problem: string | null;
}
const KEY = 'home';

/** Today's lists: the ones given to this person, and the ones nobody has taken. Opens from the last copy when there is no signal. */
export function WarehouseHome() {
  const { value, reload } = useServerRead<Loaded>(async () => {
    try {
      const res = await myTaskListsAction();
      if (!res.ok) return { home: null, offline: false, problem: res.error };
      kept.set(KEY, res.data);
      return { home: res.data, offline: false, problem: null };
    } catch {
      return { home: kept.get(KEY) as Home | null, offline: true, problem: null };
    }
  }, 'home');
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const home = value?.home ?? null;
  const offline = value?.offline === true;

  const take = async (id: string) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(takeTaskListAction(id));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else reload();
  };

  if (value === null) return <p className="text-sm text-fg-muted" aria-busy="true">Loading your lists…</p>;
  if (value.problem !== null) return <Tell kind="error" title={value.problem} />;
  if (home === null) return <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">{offline ? 'This phone has no copy of your lists yet. Open the app once with signal.' : 'Loading your lists…'}</LiveRegion>;
  return (
    <div className="space-y-5">
      <Message notice={notice} />
      {offline ? <LiveRegion as="p" className="text-sm text-amber-700" kind="status">No signal. These are the lists as they were when the phone last had it.</LiveRegion> : null}
      <section aria-label="My lists" className="space-y-2">
        <h1 className="text-lg font-bold text-fg-strong">My lists</h1>
        {home.mine.length === 0 ? <p className="rounded-xl border border-dashed border-line p-5 text-center text-sm text-fg-muted">Nothing is given to you. Take one below, or ask your supervisor.</p> : (
          <ul className="space-y-2">{home.mine.map((l) => <li key={l.id}><ListCard list={l} action={<Link href={`/warehouse/lists/${l.id}`} className={primaryClass}>Open</Link>} /></li>)}</ul>
        )}
      </section>
      <section aria-label="Waiting for someone" className="space-y-2">
        <h2 className="text-base font-bold text-fg-strong">Nobody has these yet</h2>
        {home.open.length === 0 ? <p className="text-sm text-fg-muted">No list is waiting.</p> : (
          <ul className="space-y-2">{home.open.map((l) => <li key={l.id}><ListCard list={l} action={<button type="button" className={buttonClass} disabled={busy || offline} onClick={() => void take(l.id)}>Take it</button>} /></li>)}</ul>
        )}
      </section>
      <section aria-label="Pallets">
        <Link href="/warehouse/pallets" className={`${buttonClass} min-h-12 w-full`}>Move a pallet</Link>
      </section>
    </div>
  );
}

function ListCard({ list, action }: { list: Row; action: React.ReactNode }) {
  return (
    <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}>
      <div className="min-w-0">
        <p className="text-base font-bold text-fg-strong">{list.number}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-fg-muted">
          <Chip tone="sky">{TASK_KIND_WORDS[list.kind]}</Chip>
          <span>{list.locationCode}</span>
          <span>{String(list.total - list.open)} of {String(list.total)} done</span>
          {list.priority > 0 ? <Chip tone="amber">Urgent</Chip> : null}
        </p>
      </div>
      {action}
    </div>
  );
}
