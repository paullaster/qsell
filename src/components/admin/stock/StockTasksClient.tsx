'use client';

import { Tell } from '@/components/feedback/Tell';
import { use, useId, useState } from 'react';
import {
  assignTaskListAction,
  cancelTaskListAction,
  makePutAwayListAction,
  refillPickFacesAction,
  setTaskListPriorityAction,
  skipTaskAction,
  taskListAction,
  taskListsPageAction,
} from '@/server/domains/stock/task-actions';
import type { ListView } from '@/server/domains/stock/tasks';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { useServerRead } from '@/components/ui/useServerRead';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';
import { OVERRIDE_REASON_WORDS, SHORT_REASON_WORDS, TASK_KIND_WORDS, TASK_LIST_STATE_WORDS, TASK_STATE_WORDS, canCancel, type TaskKind, type TaskListState } from '@/lib/bins-tasks';
import type { Choice } from '@/lib/payment-options';

type Row = Awaited<ReturnType<typeof taskListsPageAction>> extends infer R ? (R extends { ok: true; data: { rows: (infer X)[] } } ? X : never) : never;

const STATE_TONE: Record<TaskListState, 'green' | 'amber' | 'gray' | 'sky'> = { open: 'amber', assigned: 'sky', in_progress: 'sky', done: 'green', partly_done: 'amber', cancelled: 'gray' };
const KINDS: [string, string][] = [['', 'All'], ...(Object.entries(TASK_KIND_WORDS) as [TaskKind, string][]).filter(([k]) => k !== 'count')];
const STATES: [string, string][] = [['active', 'Waiting or being done'], ['done', 'Done'], ['partly_done', 'Done in part'], ['cancelled', 'Cancelled']];

/**
 * The supervisor's board: every job list of the warehouse, who has it and how far it has got. Lists are made from what is waiting
 * in the receiving bin, from orders, deliveries and transfers, and from pick faces that have run low; a supervisor gives them out,
 * puts urgent ones first, and cancels what is no longer needed. Design: docs/architecture/bins-and-putaway.md §15.
 */
export function StockTasksClient({ canManage }: { canManage: Promise<boolean> }) {
  const manage = use(canManage);
  const when = useWhen();
  const [kind, setKind] = useState('');
  const [state, setState] = useState('active');
  const [place, setPlace] = useState<Choice | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const list = usePagedList<Row, { kind: string; state: string; locationId: string }>({
    load: (filters, cursor) => taskListsPageAction({ ...filters, cursor }),
    filters: { kind, state, locationId: place?.id ?? '' },
  });

  const makePutAway = async () => {
    if (place === null) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(makePutAwayListAction(place.id, {}));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const made = res.data.list;
    setNotice({ kind: 'ok', text: made === null ? 'Nothing is waiting to be put away.' : `${made.number} was made for ${String(made.tasks)} jobs.` });
    list.reload();
  };
  const makeRefill = async () => {
    if (place === null) return;
    setBusy(true);
    setNotice(null);
    const res = await attempt(refillPickFacesAction({ locationId: place.id }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const d = res.data;
    let words = `${d.lists[0]?.number ?? 'A list'} was made for ${String(d.lists[0]?.tasks ?? 0)} refills.`;
    if (d.lists.length === 0) words = d.due === 0 ? 'No pick face is below its minimum.' : 'The faces below their minimum already have a refill on the way.';
    setNotice({ kind: 'ok', text: words });
    list.reload();
  };

  const emptyWords = list.phase === 'idle' && list.rows.length === 0 ? 'No lists match. Goods that wait in a receiving bin, orders to pick and pick faces that run low make lists for the floor.' : 'Choose a list to see its jobs.';
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Warehouse jobs" intro="The lists people work from on the warehouse floor: putting goods away, picking orders, refilling pick faces and moving stock." />
      <Message notice={notice} />

      <section className={`${cardClass} space-y-3`} aria-label="Filter and make lists">
        <div className="grid grid-cols-1 items-end gap-3 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <ChoicePicker label="Place" source="stock-locations" choice={place} onChoice={setPlace} placeholder="Every place" clearable />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of list">
            {KINDS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={kind === id} className={kind === id ? primaryClass : buttonClass} onClick={() => setKind(id)}>{label}</button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="State">
            {STATES.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={state === id} className={state === id ? primaryClass : buttonClass} onClick={() => setState(id)}>{label}</button>
            ))}
          </div>
          {manage ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={busy || place === null} onClick={() => void makePutAway()} title={place === null ? 'Choose a place first' : undefined}>Make a put-away list</button>
              <button type="button" className={buttonClass} disabled={busy || place === null} onClick={() => void makeRefill()} title={place === null ? 'Choose a place first' : undefined}>Refill pick faces</button>
            </div>
          ) : null}
        </div>
      </section>

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p>
      ) : null}
      {list.phase === 'loading' ? <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p> : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:items-start">
        <ul className="space-y-2" aria-label="Job lists">
          {list.rows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setOpen(r.id)} aria-current={open === r.id} className={`w-full rounded-xl border p-3 text-left sm:p-4 ${open === r.id ? 'border-indigo-500 bg-indigo-500/10' : 'border-line bg-surface-raised hover:bg-hover'}`}>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-fg-strong">{r.number} <span className="font-normal text-fg-muted">· {TASK_KIND_WORDS[r.kind]} · {r.locationCode}</span></span>
                  <Chip tone={STATE_TONE[r.state]}>{TASK_LIST_STATE_WORDS[r.state]}</Chip>
                </span>
                <span className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-fg-muted">
                  <span>{String(r.total - r.open)} of {String(r.total)} done</span>
                  <span>{r.assigneeName === null ? 'Nobody has it yet' : `With ${r.assigneeName}`}</span>
                  {r.priority === 0 ? null : <span>Priority {r.priority > 0 ? `+${String(r.priority)}` : String(r.priority)}</span>}
                  <span>Made {when(r.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="xl:sticky xl:top-4">
          {open === null ? <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">{emptyWords}</p> : (
            <ListDetail key={open} id={open} manage={manage} onChanged={(words) => { setNotice(words === null ? null : { kind: 'ok', text: words }); list.reload(); }} />
          )}
        </div>
      </div>
      {list.cursor !== null ? <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button> : null}
    </div>
  );
}

function ListDetail({ id, manage, onChanged }: { id: string; manage: boolean; onChanged: (words: string | null) => void }) {
  const uid = useId();
  const when = useWhen();
  const { value, reload } = useServerRead(() => taskListAction(id), id);
  const [who, setWho] = useState<Choice | null>(null);
  const [asking, setAsking] = useState<'cancel' | { skip: string } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (call: () => Promise<{ ok: true } | { ok: false; error: string }>, words: string) => {
    setBusy(true);
    setProblem(null);
    const res = await attempt(call());
    setBusy(false);
    if (!res.ok) {
      setProblem(res.error);
      return;
    }
    setAsking(null);
    setReason('');
    setWho(null);
    reload();
    onChanged(words);
  };

  if (value === null) return <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p>;
  if (!value.ok) return <LoadFailed error={value.error} />;
  const l: ListView = value.data.list;
  return (
    <section className={`${cardClass} space-y-3`} aria-label={`${l.number} jobs`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-fg-strong">{l.number} <span className="text-sm font-normal text-fg-muted">{TASK_KIND_WORDS[l.kind]} · {l.locationCode}</span></h2>
          <p className="text-sm text-fg-muted">{l.note}</p>
        </div>
        <Chip tone={STATE_TONE[l.state]}>{TASK_LIST_STATE_WORDS[l.state]}</Chip>
      </div>
      <p className="text-xs text-fg-muted">
        Made {when(l.createdAt)}{l.startedAt === null ? '' : `, started ${when(l.startedAt)}`}{l.finishedAt === null ? '' : `, finished ${when(l.finishedAt)}`}.
        {l.cancelledReason === null ? '' : ` Cancelled: ${l.cancelledReason}.`}
      </p>
      <Tell kind="error" title={problem} />

      <div className="overflow-hidden rounded-xl border border-line" role="table" aria-label="Jobs">
        <div role="row" className="hidden grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_5rem_4rem_minmax(0,1fr)] gap-x-3 border-b border-line bg-surface-sunken/60 px-3 py-2 text-xs font-semibold text-fg-muted md:grid">
          <span role="columnheader">#</span><span role="columnheader">Product</span><span role="columnheader">From</span><span role="columnheader">To</span><span role="columnheader" className="text-right">Quantity</span><span role="columnheader">Unit</span><span role="columnheader">State</span>
        </div>
        {l.tasks.map((t) => (
          <div key={t.id} role="row" className="grid grid-cols-1 gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 text-sm last:border-b-0 md:grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_5rem_4rem_minmax(0,1fr)] md:items-center">
            <span role="cell" className="text-xs tabular-nums text-fg-muted">{t.sequence}</span>
            <span role="cell" className="min-w-0 break-words text-fg-strong">{t.productName}{t.lotCode === null ? '' : <span className="text-xs text-fg-muted"> · batch {t.lotCode}{t.expiresOn === null ? '' : `, expires ${t.expiresOn}`}</span>}</span>
            <span role="cell" className="font-mono text-xs">{t.fromBinCode ?? ''}</span>
            <span role="cell" className="font-mono text-xs">{t.doneToBinCode ?? t.toBinCode ?? ''}</span>
            <span role="cell" className="tabular-nums md:text-right">{t.state === 'open' ? String(t.quantity) : `${String(t.quantityDone)} of ${String(t.quantity)}`}</span>
            <span role="cell" className="text-xs text-fg-muted">{t.unit}</span>
            <span role="cell" className="text-xs">
              {TASK_STATE_WORDS[t.state] ?? t.state}
              {t.shortReason === null ? '' : `: ${SHORT_REASON_WORDS[t.shortReason] ?? t.shortReason}`}
              {t.overrideReason === null ? '' : `, ${(OVERRIDE_REASON_WORDS[t.overrideReason] ?? t.overrideReason).toLowerCase()}`}
              {t.doneBy === null ? '' : ` by ${t.doneBy}`}
              {manage && t.state === 'open' && canCancel(l.state) ? (
                <button type="button" className="ml-2 text-indigo-700 underline-offset-2 hover:underline" onClick={() => { setAsking({ skip: t.id }); setReason(''); }}>Set aside</button>
              ) : null}
            </span>
            <span role="cell" className="text-xs text-fg-muted md:col-span-7">{t.trace}</span>
          </div>
        ))}
      </div>

      {manage && canCancel(l.state) ? (
        <div className="space-y-3 border-t border-line pt-3">
          <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
            <ChoicePicker label="Give to" source="stock-staff" choice={who} onChoice={setWho} placeholder={l.assigneeName ?? 'Choose a person'} />
            <button type="button" className={buttonClass} disabled={busy || who === null} onClick={() => void run(() => assignTaskListAction(l.id, who?.id, l.version), `${l.number} was given to ${who?.label ?? 'them'}.`)}>Give out</button>
            <button type="button" className={buttonClass} disabled={busy || l.assigneeUserId === null} onClick={() => void run(() => assignTaskListAction(l.id, '', l.version), `${l.number} was taken back.`)}>Take back</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => setTaskListPriorityAction(l.id, Math.min(l.priority + 1, 9)), 'It will be done sooner.')}>Do sooner</button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => setTaskListPriorityAction(l.id, Math.max(l.priority - 1, -9)), 'It will be done later.')}>Do later</button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => { setAsking('cancel'); setReason(''); }}>Cancel the list</button>
          </div>
        </div>
      ) : null}

      {asking === null ? null : (
        <form className="space-y-2 rounded-xl border border-line bg-surface-sunken p-3 text-sm" aria-label={asking === 'cancel' ? 'Cancel the list' : 'Set a job aside'} onSubmit={(e) => { e.preventDefault(); void run(asking === 'cancel' ? () => cancelTaskListAction(l.id, reason) : () => skipTaskAction(asking.skip, reason), asking === 'cancel' ? `${l.number} was cancelled.` : 'The job was set aside.'); }}>
          <Field id={`${uid}-why`} label={asking === 'cancel' ? 'Why is the list cancelled?' : 'Why is the job set aside?'}>
            <input id={`${uid}-why`} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} maxLength={200} autoComplete="off" autoFocus />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryClass} disabled={busy || reason.trim() === ''}>{asking === 'cancel' ? 'Yes, cancel it' : 'Yes, set it aside'}</button>
            <button type="button" className={buttonClass} onClick={() => setAsking(null)}>Keep it</button>
          </div>
        </form>
      )}
    </section>
  );
}
