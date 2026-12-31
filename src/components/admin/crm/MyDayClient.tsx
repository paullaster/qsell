'use client';

import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useEffect, useId, useState } from 'react';
import { CalendarClock, Check, Pencil, Plus, XCircle } from 'lucide-react';
import { activityListAction, activityTotalsAction, cancelActivityAction, completeActivityAction, rescheduleActivityAction } from '@/server/domains/crm/activity-actions';
import type { ActivityRow, ActivityTotals } from '@/server/domains/crm/activities';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { ACTIVITY_KINDS, EMPTY_ACTIVITY_FILTER, activityFiltersInUse, timeText, type ActivityFilter } from '@/lib/crm-activities';
import { ActivityDialog } from './ActivityDialog';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof activityListAction>>, { ok: true }>;

export function MyDayClient({ firstPage }: { firstPage: ReturnType<typeof activityListAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Day first={first} />;
}

const VIEWS: { id: string; label: string; set: Partial<ActivityFilter> }[] = [
  { id: 'open', label: 'Everything open', set: {} },
  { id: 'overdue', label: 'Overdue', set: { view: 'overdue' } },
  { id: 'today', label: 'Today', set: { view: 'today' } },
  { id: 'week', label: 'Next 7 days', set: { view: 'week' } },
  { id: 'undated', label: 'No day', set: { view: 'undated' } },
  { id: 'done', label: 'Finished', set: { view: 'done' } },
];
const TONE = { overdue: 'red', today: 'amber', soon: 'sky', later: 'gray', undated: 'gray', closed: 'green' } as const;
const WORDS = { overdue: 'Overdue', today: 'Today', soon: 'This week', later: 'Later', undated: 'No day', closed: 'Finished' } as const;
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

function Day({ first }: { first: First }) {
  const date = useDate();
  const [filter, setFilter] = useState<ActivityFilter>(EMPTY_ACTIVITY_FILTER);
  const [totals, setTotals] = useState<ActivityTotals | null>(null);
  const [stamp, setStamp] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [editing, setEditing] = useState<ActivityRow | 'new' | null>(null);
  const [finishing, setFinishing] = useState<ActivityRow | null>(null);
  const [moving, setMoving] = useState<ActivityRow | null>(null);
  const [customer, setCustomer] = useState<Choice | null>(null);
  const can = first.data.can;
  const query = filter.query.trim();
  const patch = (p: Partial<ActivityFilter>) => setFilter((f) => ({ ...f, ...p }));
  const list = usePagedList<ActivityRow, ActivityFilter>({
    load: async (f, cursor) => {
      const res = await activityListAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });
  const signature = JSON.stringify({ ...filter, query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void activityTotalsAction(JSON.parse(signature)).then((r) => {
        if (current && r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);
  const changed = (text: string) => {
    setNotice({ kind: 'ok', text });
    list.reload();
    setStamp((n) => n + 1);
  };
  const inUse = activityFiltersInUse(filter);
  const activeView = VIEWS.find((v) => (v.set.view ?? 'open') === filter.view)?.id ?? 'open';
  const columns: Column<ActivityRow>[] = [
    {
      id: 'what',
      header: 'What',
      card: 'title',
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.subject}</span>
          <span className="block text-xs font-normal text-fg-muted">{ACTIVITY_KINDS[r.kind]}{r.about === null ? '' : ` · ${r.about}`}{r.outcome === null ? '' : ` · ${r.outcome}`}</span>
        </>
      ),
    },
    { id: 'customer', header: 'Customer', width: 'w-[16%]', card: 'subtitle', cell: (r) => (r.customerId === null ? '' : <Link className="underline-offset-2 hover:underline" href={`/admin/customers/${r.customerId}`}>{r.customerName}</Link>) },
    { id: 'due', header: 'Due', width: 'w-[13%]', sort: { asc: 'due' }, cell: (r) => (r.dueOn === null ? '' : `${date(r.dueOn)}${r.dueMinute === null ? '' : ` ${timeText(r.dueMinute)}`}`) },
    { id: 'when', header: 'State', width: 'w-[10%]', card: 'status', cell: (r) => <Chip tone={TONE[r.when]}>{WORDS[r.when]}</Chip> },
    { id: 'owner', header: 'For', width: 'w-[10%]', cell: (r) => (r.ownerId === first.data.me ? '' : (r.ownerName ?? '')) },
    {
      id: 'actions',
      header: 'Actions',
      width: 'w-[14%]',
      card: 'detail',
      cell: (r) =>
        r.status !== 'open' || !can.update ? null : (
          <RowActions
            subject={r.subject}
            actions={[
              { id: 'done', label: 'Done', icon: Check, pinned: true, primary: true, onSelect: () => setFinishing(r) },
              { id: 'move', label: 'Move to another day', icon: CalendarClock, pinned: true, onSelect: () => setMoving(r) },
              { id: 'change', label: 'Change', icon: Pencil, onSelect: () => setEditing(r) },
              { id: 'cancel', label: 'Cancel', icon: XCircle, danger: true, onSelect: () => void attempt(cancelActivityAction({ id: r.id })).then((x) => (x.ok ? changed('The activity was cancelled.') : setNotice({ kind: 'error', text: x.error }))) },
            ]}
          />
        ),
    },
  ];
  return (
    <div className="w-full space-y-5">
      <PageHeader title="My day" intro="What you have to do, soonest first." actions={can.create ? <button type="button" className={primaryClass} onClick={() => setEditing('new')}><Plus className="mr-1 inline h-4 w-4" aria-hidden /> Add an activity</button> : null} />
      <Message notice={notice} />
      <FigureTiles
        label="Figures"
        tiles={[
          { key: 'overdue', title: 'Overdue', pressLabel: 'Show what is overdue', onPress: () => patch({ view: 'overdue' }), ...(totals !== null && totals.overdue > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.overdue)}</span> },
          { key: 'today', title: 'Today', pressLabel: 'Show today', onPress: () => patch({ view: 'today' }), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.today)}</span> },
          { key: 'week', title: 'Next 7 days', pressLabel: 'Show the next 7 days', onPress: () => patch({ view: 'week' }), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.week)}</span> },
          { key: 'undated', title: 'No day', pressLabel: 'Show what has no day', onPress: () => patch({ view: 'undated' }), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.undated)}</span> },
        ]}
      />
      {totals === null || totals.days.length === 0 ? null : (
        <section aria-label="The week ahead" className="flex flex-wrap gap-2">
          {totals.days.map((d) => (
            <span key={d.day} className="rounded-lg border border-line px-3 py-1.5 text-sm"><span className="font-semibold">{date(d.day)}</span> <span className="tabular-nums text-fg-muted">{d.count}</span></span>
          ))}
        </section>
      )}
      <QuickViews views={VIEWS} active={activeView} onPick={(id) => patch({ view: (VIEWS.find((v) => v.id === id)?.set.view ?? 'open') })} />
      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="What the activity says"
        inUse={inUse}
        onClear={() => { setFilter(EMPTY_ACTIVITY_FILTER); setCustomer(null); }}
        main={
          <>
            <ChoicePicker label="Kind" source="crm-activity-kinds" choice={filter.kind === '' ? null : { id: filter.kind, label: ACTIVITY_KINDS[filter.kind] }} onChoice={(c) => patch({ kind: (c?.id ?? '') as ActivityFilter['kind'] })} placeholder="Any kind" clearable />
            <ChoicePicker label="Customer" source="trade-customers" choice={customer} onChoice={(c) => { setCustomer(c); patch({ customerId: c?.id ?? '' }); }} placeholder="Any customer" clearable />
            {can.wide ? <ChoicePicker label="Whose" source="crm-staff-people" choice={filter.who === 'me' ? null : { id: filter.who, label: filter.who === 'anyone' ? 'Everyone' : 'Someone else' }} onChoice={(c) => patch({ who: c?.id ?? 'me' })} placeholder="Mine" clearable /> : null}
          </>
        }
      />
      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}
      <DataList
        label="Activities"
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="activity-row"
        columns={columns}
        sort={filter.sort}
        onSort={(key) => patch({ sort: key === 'due' ? 'due' : 'newest' })}
        loading={list.phase === 'loading'}
        empty={query === '' && inUse === 0 ? 'Nothing to do. Add a task, a call or a follow-up.' : 'No activity matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.when === 'overdue' ? 'attention' : undefined)}
      />
      {editing === null ? null : <ActivityDialog activity={editing === 'new' ? null : editing} wide={can.wide} onClose={() => setEditing(null)} onSaved={(t) => { setEditing(null); changed(t); }} />}
      {finishing === null ? null : <FinishDialog activity={finishing} onClose={() => setFinishing(null)} onDone={(t) => { setFinishing(null); changed(t); }} />}
      {moving === null ? null : <MoveDialog activity={moving} onClose={() => setMoving(null)} onDone={(t) => { setMoving(null); changed(t); }} />}
    </div>
  );
}

function FinishDialog({ activity, onClose, onDone }: { activity: ActivityRow; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [outcome, setOutcome] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Done: ${activity.subject}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void (async () => { setBusy(true); setError(null); const r = await attempt(completeActivityAction({ id: activity.id, outcome })); setBusy(false); if (r.ok) onDone(r.data.nextId === null ? 'It is done.' : 'It is done, and the next one is made.'); else setError(r.error); })(); }}>
        <Tell kind="error" title={error} />
        <Field id={`${uid}-out`} label="What came of it" hint="Optional."><input id={`${uid}-out`} className={fieldClass} value={outcome} onChange={(e) => setOutcome(e.target.value)} maxLength={1000} autoComplete="off" /></Field>
        <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Done'}</button><button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function MoveDialog({ activity, onClose, onDone }: { activity: ActivityRow; onClose: () => void; onDone: (text: string) => void }) {
  const uid = useId();
  const [day, setDay] = useState(activity.dueOn ?? '');
  const [time, setTime] = useState(timeText(activity.dueMinute));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Move: ${activity.subject}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void (async () => { setBusy(true); setError(null); const r = await attempt(rescheduleActivityAction({ id: activity.id, dueOn: day, dueTime: time })); setBusy(false); if (r.ok) onDone('The activity was moved.'); else setError(r.error); })(); }}>
        <Tell kind="error" title={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${uid}-d`} label="New day"><input id={`${uid}-d`} className={fieldClass} type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
          <Field id={`${uid}-t`} label="Time" hint="Optional."><input id={`${uid}-t`} className={fieldClass} type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Saving…' : 'Move'}</button><button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Cancel</button></div>
      </form>
    </Modal>
  );
}
