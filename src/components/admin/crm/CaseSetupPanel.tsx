'use client';

import { use, useEffect, useId, useState } from 'react';
import { addCaseTypeAction, addPriorityAction, addQueueAction, addQueueMemberAction, addResolutionCodeAction, caseSetupAction, makeDefaultPriorityAction, makeDefaultQueueAction, removeQueueMemberAction, setCaseTypeActiveAction, setPriorityActiveAction, setQueueActiveAction, setResolutionCodeActiveAction } from '@/server/domains/crm/case-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

type Loaded = Extract<Awaited<ReturnType<typeof caseSetupAction>>, { ok: true }>['data'];
type Run = (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => Promise<void>;

export function CaseSetupPanel({ firstPromise }: { firstPromise: ReturnType<typeof caseSetupAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const [data, setData] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(caseSetupAction()).then((r) => {
      if (current && r.ok) setData(r.data);
    });
    return () => {
      current = false;
    };
  }, [reload]);
  const run: Run = async (call, done, after) => {
    setNotice(null);
    const r = await attempt(call);
    if (r.ok) {
      setNotice({ kind: 'ok', text: done });
      after?.();
      setReload((n) => n + 1);
    } else setNotice({ kind: 'error', text: 'error' in r && r.error !== undefined ? r.error : 'That did not work.' });
  };
  return (
    <div className="space-y-5">
      <Message notice={notice} />
      <div className="grid gap-5 lg:grid-cols-3">
        <NamedList title="What cases are about" label="Case types" rows={data.types} add={(name) => addCaseTypeAction({ name })} toggle={(id, active) => setCaseTypeActiveAction({ id, active })} run={run} />
        <NamedList title="How cases end" label="Resolutions" rows={data.resolutions} add={(name) => addResolutionCodeAction({ name })} toggle={(id, active) => setResolutionCodeActiveAction({ id, active })} run={run} />
        <PriorityList rows={data.priorities} run={run} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {data.queues.map((q) => (
          <QueueCard key={q.id} queue={q} run={run} />
        ))}
        <NewQueue run={run} />
      </div>
    </div>
  );
}

function NamedList({ title, label, rows, add, toggle, run }: { title: string; label: string; rows: { id: string; name: string; isActive: boolean }[]; add: (name: string) => Promise<{ ok: boolean; error?: string }>; toggle: (id: string, active: boolean) => Promise<{ ok: boolean; error?: string }>; run: Run }) {
  const uid = useId();
  const [name, setName] = useState('');
  return (
    <section className={`${cardClass} space-y-3`} aria-label={label}>
      <h2 className="text-base font-bold text-fg-strong">{title}</h2>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span>{r.name} {r.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
            <button type="button" className={buttonClass} onClick={() => void run(toggle(r.id, !r.isActive), r.isActive ? `${r.name} is no longer offered.` : `${r.name} is offered again.`)}>{r.isActive ? 'Stop using' : 'Use again'}</button>
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" aria-label={`Add to ${label}`} onSubmit={(e) => { e.preventDefault(); void run(add(name), `${name} was added.`, () => setName('')); }}>
        <div className="min-w-40 flex-1"><Field id={`${uid}-n`} label="New"><input id={`${uid}-n`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field></div>
        <button type="submit" className={primaryClass}>Add</button>
      </form>
    </section>
  );
}

function PriorityList({ rows, run }: { rows: Loaded['priorities']; run: Run }) {
  const uid = useId();
  const [name, setName] = useState('');
  const [rank, setRank] = useState('');
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Priorities">
      <h2 className="text-base font-bold text-fg-strong">Priorities</h2>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span>{r.name} <span className="text-xs text-fg-muted">rank {r.rank}</span> {r.isDefault ? <Chip tone="green">Usual</Chip> : null} {r.isActive ? null : <Chip tone="gray">Not used</Chip>}</span>
            <span className="flex gap-1.5">
              {!r.isDefault && r.isActive ? <button type="button" className={buttonClass} onClick={() => void run(makeDefaultPriorityAction({ id: r.id }), `${r.name} is now the usual priority.`)}>Make usual</button> : null}
              {r.isDefault ? null : <button type="button" className={buttonClass} onClick={() => void run(setPriorityActiveAction({ id: r.id, active: !r.isActive }), r.isActive ? `${r.name} is no longer offered.` : `${r.name} is offered again.`)}>{r.isActive ? 'Stop using' : 'Use again'}</button>}
            </span>
          </li>
        ))}
      </ul>
      <form className="grid gap-2 sm:grid-cols-[1fr_6rem_auto] sm:items-end" aria-label="Add a priority" onSubmit={(e) => { e.preventDefault(); void run(addPriorityAction({ name, rank }), `${name} was added.`, () => { setName(''); setRank(''); }); }}>
        <Field id={`${uid}-pn`} label="New priority"><input id={`${uid}-pn`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" /></Field>
        <Field id={`${uid}-pr`} label="Rank" hint="Bigger is more urgent"><input id={`${uid}-pr`} className={`${fieldClass} text-right tabular-nums`} value={rank} onChange={(e) => setRank(e.target.value)} inputMode="numeric" maxLength={2} autoComplete="off" /></Field>
        <button type="submit" className={primaryClass}>Add</button>
      </form>
    </section>
  );
}

function QueueCard({ queue, run }: { queue: Loaded['queues'][number]; run: Run }) {
  const [person, setPerson] = useState<Choice | null>(null);
  return (
    <section className={`${cardClass} space-y-3`} aria-label={`Queue ${queue.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">{queue.name} {queue.isDefault ? <Chip tone="green">Usual</Chip> : null} {queue.isActive ? null : <Chip tone="gray">Not used</Chip>}</h2>
        <span className="flex gap-1.5">
          {!queue.isDefault && queue.isActive ? <button type="button" className={buttonClass} onClick={() => void run(makeDefaultQueueAction({ id: queue.id }), `${queue.name} now takes new cases.`)}>Make usual</button> : null}
          {queue.isDefault ? null : <button type="button" className={buttonClass} onClick={() => void run(setQueueActiveAction({ id: queue.id, active: !queue.isActive }), queue.isActive ? `${queue.name} is no longer used.` : `${queue.name} is used again.`)}>{queue.isActive ? 'Stop using' : 'Use again'}</button>}
        </span>
      </div>
      <p className="text-xs text-fg-muted">{queue.members.length === 0 ? 'Nobody is named, so anyone with the right to work cases can take them.' : 'Only these people can take its cases.'}</p>
      <ul className="space-y-1.5">
        {queue.members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span>{m.name}</span>
            <button type="button" className={buttonClass} aria-label={`Remove ${m.name} from ${queue.name}`} onClick={() => void run(removeQueueMemberAction({ queueId: queue.id, userId: m.id }), `${m.name} was removed.`)}>Remove</button>
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" aria-label={`Add a person to ${queue.name}`} onSubmit={(e) => { e.preventDefault(); void run(addQueueMemberAction({ queueId: queue.id, userId: person?.id ?? '' }), `${person?.label ?? 'The person'} was added.`, () => setPerson(null)); }}>
        <div className="min-w-48 flex-1"><ChoicePicker label="Add a person" source="crm-staff" choice={person} onChoice={setPerson} placeholder="Search staff by name" clearable={false} /></div>
        <button type="submit" className={primaryClass} disabled={person === null}>Add</button>
      </form>
    </section>
  );
}

function NewQueue({ run }: { run: Run }) {
  const uid = useId();
  const [name, setName] = useState('');
  return (
    <form className={`${cardClass} flex flex-wrap items-end gap-2`} aria-label="Add a queue" onSubmit={(e) => { e.preventDefault(); void run(addQueueAction({ name }), `${name} was added.`, () => setName('')); }}>
      <div className="min-w-48 flex-1"><Field id={`${uid}-q`} label="New queue"><input id={`${uid}-q`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" /></Field></div>
      <button type="submit" className={primaryClass}>Add</button>
    </form>
  );
}
