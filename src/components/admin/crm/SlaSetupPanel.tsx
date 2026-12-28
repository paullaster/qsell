'use client';

import { use, useEffect, useId, useState } from 'react';
import { addCalendarAction, addEscalationAction, addHolidayAction, addPolicyAction, makeDefaultCalendarAction, removeEscalationAction, removeHolidayAction, removeTargetAction, setCalendarActiveAction, setCalendarAlwaysOpenAction, setCalendarHoursAction, setPolicyActiveAction, setTargetAction, slaSetupAction } from '@/server/domains/crm/sla-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { SLA_KINDS, WEEKDAYS, type SlaKind } from '@/lib/crm-sla';
import type { Choice } from '@/lib/payment-options';

type Loaded = Extract<Awaited<ReturnType<typeof slaSetupAction>>, { ok: true }>['data'];
type Run = (call: Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => Promise<void>;

export function SlaSetupPanel({ firstPromise }: { firstPromise: ReturnType<typeof slaSetupAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Panel initial={res.data} /> : <LoadFailed error={res.error} />;
}

function Panel({ initial }: { initial: Loaded }) {
  const uid = useId();
  const [data, setData] = useState(initial);
  const [notice, setNotice] = useState<Notice>(null);
  const [reload, setReload] = useState(0);
  const [calName, setCalName] = useState('');
  useEffect(() => {
    if (reload === 0) return;
    let current = true;
    void attempt(slaSetupAction()).then((r) => {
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
      <p className="text-sm text-fg-muted">Service times are counted in the working hours of a calendar. Until a calendar, a policy and its times are entered, cases carry no service clock.</p>
      <div className="grid gap-5 lg:grid-cols-2">
        {data.calendars.map((c) => (
          <CalendarCard key={`${c.id}-${c.hours.length}-${c.holidays.length}`} calendar={c} run={run} />
        ))}
        <form className={`${cardClass} flex flex-wrap items-end gap-2`} aria-label="Add a calendar" onSubmit={(e) => { e.preventDefault(); void run(addCalendarAction({ name: calName }), `${calName} was added.`, () => setCalName('')); }}>
          <div className="min-w-48 flex-1"><Field id={`${uid}-cal`} label="New calendar"><input id={`${uid}-cal`} className={fieldClass} value={calName} onChange={(e) => setCalName(e.target.value)} maxLength={60} autoComplete="off" /></Field></div>
          <button type="submit" className={primaryClass}>Add</button>
        </form>
      </div>
      {data.calendars.length === 0 ? null : (
        <div className="grid gap-5 lg:grid-cols-2">
          {data.policies.map((p) => (
            <PolicyCard key={p.id} policy={p} run={run} />
          ))}
          <NewPolicy run={run} />
        </div>
      )}
    </div>
  );
}

const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;

function CalendarCard({ calendar, run }: { calendar: Loaded['calendars'][number]; run: Run }) {
  const uid = useId();
  const initialWindows = Object.fromEntries(WEEK.map((wd) => [wd, calendar.hours.find((h) => h.weekday === wd) ?? null]));
  const [win, setWin] = useState<Record<number, { from: string; to: string } | null>>(initialWindows);
  const [holiday, setHoliday] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const set = (wd: number, part: 'from' | 'to', value: string) => setWin((w) => ({ ...w, [wd]: { from: w[wd]?.from ?? '08:00', to: w[wd]?.to ?? '17:00', [part]: value } }));
  const save = () => run(setCalendarHoursAction({ id: calendar.id, hours: WEEK.flatMap((wd) => { const w = win[wd]; return w === null || w === undefined ? [] : [{ weekday: wd, from: w.from, to: w.to }]; }) }), 'The hours were saved.');
  return (
    <section className={`${cardClass} space-y-3`} aria-label={`Calendar ${calendar.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">{calendar.name} {calendar.isDefault ? <Chip tone="green">Usual</Chip> : null} {calendar.isActive ? null : <Chip tone="gray">Not used</Chip>}</h2>
        <span className="flex flex-wrap gap-1.5">
          {!calendar.isDefault && calendar.isActive ? <button type="button" className={buttonClass} onClick={() => void run(makeDefaultCalendarAction({ id: calendar.id }), `${calendar.name} is now the usual calendar.`)}>Make usual</button> : null}
          {calendar.isDefault ? null : <button type="button" className={buttonClass} onClick={() => void run(setCalendarActiveAction({ id: calendar.id, active: !calendar.isActive }), calendar.isActive ? `${calendar.name} is no longer used.` : `${calendar.name} is used again.`)}>{calendar.isActive ? 'Stop using' : 'Use again'}</button>}
        </span>
      </div>
      <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={calendar.alwaysOpen} onChange={(e) => void run(setCalendarAlwaysOpenAction({ id: calendar.id, alwaysOpen: e.target.checked }), e.target.checked ? 'Every hour counts on this calendar.' : 'Only the hours below count.')} /> Every hour of every day counts (a team that never closes)</label>
      {calendar.alwaysOpen ? null : (
        <>
          <ul className="space-y-1.5">
            {WEEK.map((wd) => {
              const w = win[wd] ?? null;
              return (
                <li key={wd} className="grid grid-cols-[6.5rem_1fr_1fr_auto] items-center gap-2 text-sm">
                  <span>{WEEKDAYS[wd - 1]}</span>
                  {w === null ? <span className="col-span-2 text-fg-muted">Closed</span> : (
                    <>
                      <input aria-label={`${WEEKDAYS[wd - 1] ?? ''} opens`} className={fieldClass} type="time" value={w.from} onChange={(e) => set(wd, 'from', e.target.value)} />
                      <input aria-label={`${WEEKDAYS[wd - 1] ?? ''} closes`} className={fieldClass} type="time" value={w.to === '24:00' ? '23:59' : w.to} onChange={(e) => set(wd, 'to', e.target.value)} />
                    </>
                  )}
                  <button type="button" className={buttonClass} onClick={() => setWin((x) => ({ ...x, [wd]: w === null ? { from: '08:00', to: '17:00' } : null }))}>{w === null ? 'Open' : 'Close'}</button>
                </li>
              );
            })}
          </ul>
          <button type="button" className={primaryClass} onClick={() => void save()}>Save the hours</button>
        </>
      )}
      <div className="space-y-1.5">
        <h3 className="text-sm font-bold text-fg-strong">Holidays</h3>
        <ul className="space-y-1">
          {calendar.holidays.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{h.day} {h.name}</span><button type="button" className={buttonClass} aria-label={`Remove ${h.name}`} onClick={() => void run(removeHolidayAction({ id: calendar.id, holidayId: h.id }), `${h.name} was removed.`)}>Remove</button></li>
          ))}
        </ul>
        <form className="grid gap-2 sm:grid-cols-[9rem_1fr_auto] sm:items-end" aria-label={`Add a holiday to ${calendar.name}`} onSubmit={(e) => { e.preventDefault(); void run(addHolidayAction({ id: calendar.id, day: holiday, name: holidayName }), `${holidayName} was added.`, () => { setHoliday(''); setHolidayName(''); }); }}>
          <Field id={`${uid}-hd`} label="Day"><input id={`${uid}-hd`} className={fieldClass} type="date" value={holiday} onChange={(e) => setHoliday(e.target.value)} /></Field>
          <Field id={`${uid}-hn`} label="Holiday"><input id={`${uid}-hn`} className={fieldClass} value={holidayName} onChange={(e) => setHolidayName(e.target.value)} maxLength={80} autoComplete="off" /></Field>
          <button type="submit" className={primaryClass}>Add</button>
        </form>
      </div>
    </section>
  );
}

function NewPolicy({ run }: { run: Run }) {
  const uid = useId();
  const [name, setName] = useState('');
  const [calendar, setCalendar] = useState<Choice | null>(null);
  const [priority, setPriority] = useState<Choice | null>(null);
  const [type, setType] = useState<Choice | null>(null);
  const [rank, setRank] = useState('');
  return (
    <form className={`${cardClass} space-y-3`} aria-label="Add a policy" onSubmit={(e) => { e.preventDefault(); void run(addPolicyAction({ name, calendarId: calendar?.id ?? '', priorityId: priority?.id ?? '', typeId: type?.id ?? '', rank }), `${name} was added.`, () => { setName(''); setCalendar(null); setPriority(null); setType(null); setRank(''); }); }}>
      <h2 className="text-base font-bold text-fg-strong">New policy</h2>
      <p className="text-xs text-fg-muted">It applies to a case when every choice below it names matches. A policy that names more wins over one that names fewer.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field id={`${uid}-pn`} label="Name"><input id={`${uid}-pn`} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" /></Field>
        <ChoicePicker label="Counted in" source="crm-calendars" choice={calendar} onChoice={setCalendar} placeholder="Choose a calendar" clearable={false} />
        <ChoicePicker label="Only for priority" source="crm-priorities" choice={priority} onChoice={setPriority} placeholder="Any priority" clearable />
        <ChoicePicker label="Only for cases about" source="crm-case-types" choice={type} onChoice={setType} placeholder="Anything" clearable />
        <Field id={`${uid}-rk`} label="Order" hint="Lower is tried first"><input id={`${uid}-rk`} className={`${fieldClass} text-right tabular-nums`} value={rank} onChange={(e) => setRank(e.target.value)} inputMode="numeric" maxLength={4} autoComplete="off" /></Field>
      </div>
      <button type="submit" className={primaryClass}>Add the policy</button>
    </form>
  );
}

function PolicyCard({ policy, run }: { policy: Loaded['policies'][number]; run: Run }) {
  const uid = useId();
  const [kind, setKind] = useState<Choice | null>(null);
  const [minutes, setMinutes] = useState('');
  const [warn, setWarn] = useState('');
  const [escKind, setEscKind] = useState<Choice | null>(null);
  const [at, setAt] = useState('');
  const [action, setAction] = useState<Choice | null>(null);
  const [priority, setPriority] = useState<Choice | null>(null);
  const [queue, setQueue] = useState<Choice | null>(null);
  return (
    <section className={`${cardClass} space-y-3`} aria-label={`Policy ${policy.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">{policy.name} {policy.isActive ? null : <Chip tone="gray">Not used</Chip>}</h2>
        <button type="button" className={buttonClass} onClick={() => void run(setPolicyActiveAction({ id: policy.id, active: !policy.isActive }), policy.isActive ? `${policy.name} is no longer used.` : `${policy.name} is used again.`)}>{policy.isActive ? 'Stop using' : 'Use again'}</button>
      </div>
      <p className="text-xs text-fg-muted">Counted in {policy.calendarName}{policy.priorityName === null ? '' : `, for ${policy.priorityName} priority`}.</p>
      <ul className="space-y-1.5">
        {policy.targets.map((t) => (
          <li key={t.kind} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
            <span>{SLA_KINDS[t.kind]}: <strong className="tabular-nums">{t.minutes}</strong> working minutes{t.warnPercent === null ? '' : `, warn at ${String(t.warnPercent)}%`}</span>
            <button type="button" className={buttonClass} aria-label={`Remove the ${SLA_KINDS[t.kind].toLowerCase()} time`} onClick={() => void run(removeTargetAction({ id: policy.id, kind: t.kind }), 'The time was removed.')}>Remove</button>
          </li>
        ))}
      </ul>
      <form className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem_auto] sm:items-end" aria-label={`Set a time on ${policy.name}`} onSubmit={(e) => { e.preventDefault(); void run(setTargetAction({ id: policy.id, kind: kind?.id ?? '', minutes, warnPercent: warn }), 'The time was saved.', () => { setKind(null); setMinutes(''); setWarn(''); }); }}>
        <ChoicePicker label="Time" source="crm-sla-kinds" choice={kind} onChoice={setKind} placeholder="Choose" clearable={false} />
        <Field id={`${uid}-m`} label="Minutes"><input id={`${uid}-m`} className={`${fieldClass} text-right tabular-nums`} value={minutes} onChange={(e) => setMinutes(e.target.value)} inputMode="numeric" maxLength={7} autoComplete="off" /></Field>
        <Field id={`${uid}-w`} label="Warn at %"><input id={`${uid}-w`} className={`${fieldClass} text-right tabular-nums`} value={warn} onChange={(e) => setWarn(e.target.value)} inputMode="numeric" maxLength={2} autoComplete="off" /></Field>
        <button type="submit" className={primaryClass}>Save</button>
      </form>
      <h3 className="text-sm font-bold text-fg-strong">When a time is missed</h3>
      <ul className="space-y-1.5">
        {policy.escalations.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{e.words}</span><button type="button" className={buttonClass} aria-label={`Remove ${e.words}`} onClick={() => void run(removeEscalationAction({ id: policy.id, escalationId: e.id }), 'The step was removed.')}>Remove</button></li>
        ))}
      </ul>
      <form className="grid gap-2 sm:grid-cols-2" aria-label={`Add a step to ${policy.name}`} onSubmit={(e) => { e.preventDefault(); void run(addEscalationAction({ id: policy.id, kind: escKind?.id ?? '', atPercent: at, action: action?.id ?? '', priorityId: priority?.id ?? '', queueId: queue?.id ?? '' }), 'The step was added.', () => { setEscKind(null); setAt(''); setAction(null); setPriority(null); setQueue(null); }); }}>
        <ChoicePicker label="For the time" source="crm-sla-kinds" choice={escKind} onChoice={setEscKind} placeholder="Choose" clearable={false} />
        <Field id={`${uid}-at`} label="At % of the time" hint="100 is when it is up"><input id={`${uid}-at`} className={`${fieldClass} text-right tabular-nums`} value={at} onChange={(e) => setAt(e.target.value)} inputMode="numeric" maxLength={4} autoComplete="off" /></Field>
        <ChoicePicker label="Then" source="crm-escalation-actions" choice={action} onChoice={(c) => { setAction(c); setPriority(null); setQueue(null); }} placeholder="Choose" clearable={false} />
        {action?.id === 'raise_priority' ? <ChoicePicker label="Raise to" source="crm-priorities" choice={priority} onChoice={setPriority} placeholder="Choose" clearable={false} /> : null}
        {action?.id === 'move_queue' ? <ChoicePicker label="Hand to" source="crm-queues" choice={queue} onChoice={setQueue} placeholder="Choose" clearable={false} /> : null}
        <div className="sm:col-span-2"><button type="submit" className={primaryClass}>Add the step</button></div>
      </form>
    </section>
  );
}

export type { SlaKind };
