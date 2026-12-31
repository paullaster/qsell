'use client';

import { useId, useState } from 'react';
import { countSchedulesAction, runCountSchedulesAction, saveCountScheduleAction, setCountScheduleActiveAction } from '@/server/domains/stock/count-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { useServerRead } from '@/components/ui/useServerRead';
import { Chip, Field, LoadFailed, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

/**
 * When each part of a location is counted again: by aisle, by how fast the products sell, every so many days. A job opens the counts
 * that are due each morning; the counters find them on the Counts screen. A count is not opened again while the last one is still open.
 */
export function CountSchedulesPanel({ manage }: { manage: boolean }) {
  const uid = useId();
  const { value, reload } = useServerRead(() => countSchedulesAction(''), 'all');
  const [adding, setAdding] = useState(false);
  const [place, setPlace] = useState<Choice | null>(null);
  const [scope, setScope] = useState<Choice | null>(null);
  const [speed, setSpeed] = useState<Choice | null>(null);
  const [name, setName] = useState('');
  const [every, setEvery] = useState('7');
  const [first, setFirst] = useState('');
  const [blind, setBlind] = useState(true);
  const [two, setTwo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(saveCountScheduleAction(place?.id, null, { name, everyDays: every, nextDueOn: first, blind, twoPerson: two, velocityClass: speed?.id ?? '', scopeBinId: scope?.id ?? '' }));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setNotice({ kind: 'ok', text: 'The schedule is saved.' });
      setAdding(false);
      setName('');
      reload();
    }
  };
  const runNow = async () => {
    setBusy(true);
    const res = await attempt(runCountSchedulesAction());
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      const d = res.data;
      setNotice({ kind: d.failed.length > 0 ? 'error' : 'ok', text: `${String(d.opened.length)} count${d.opened.length === 1 ? '' : 's'} opened${d.skipped > 0 ? `, ${String(d.skipped)} left alone because the last one is still open` : ''}${d.failed.length > 0 ? `. ${d.failed.map((f) => `${f.schedule}: ${f.error}`).join(' ')}` : '.'}` });
      reload();
    }
  };
  const toggle = async (id: string, active: boolean) => {
    const res = await attempt(setCountScheduleActiveAction(id, active));
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else reload();
  };

  let body: React.ReactNode;
  if (value === null) body = <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p>;
  else if (!value.ok) body = <LoadFailed error={value.error} />;
  else if (value.data.schedules.length === 0) body = <p className="text-sm text-fg-muted">Nothing is scheduled. Counts are opened by hand.</p>;
  else body = (
    <ul className="divide-y divide-line" aria-label="Count schedules">
      {value.data.schedules.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div className="min-w-0">
            <p className="font-semibold text-fg-strong">{s.name} <span className="font-normal text-fg-muted">· {s.locationCode}{s.scopeCode === null ? '' : `, ${s.scopeCode}`}</span></p>
            <p className="flex flex-wrap gap-1.5 text-xs text-fg-muted">
              <span>Every {String(s.everyDays)} days, next {s.nextDueOn}{s.lastRunOn === null ? '' : `, last opened ${s.lastRunOn}`}</span>
              {s.velocityClass === null ? null : <Chip tone="gray">Sales speed {s.velocityClass}</Chip>}
              {s.blind ? <Chip tone="gray">Blind</Chip> : null}
              {s.twoPerson ? <Chip tone="gray">Two people</Chip> : null}
              {s.isActive ? null : <Chip tone="amber">Switched off</Chip>}
            </p>
          </div>
          {manage ? <button type="button" className={buttonClass} onClick={() => void toggle(s.id, !s.isActive)}>{s.isActive ? 'Switch off' : 'Switch on'}</button> : null}
        </li>
      ))}
    </ul>
  );

  return (
    <section className={`${cardClass} space-y-3`} aria-label="Scheduled counts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-fg-strong">Scheduled counts</h2>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            {adding ? null : <button type="button" className={buttonClass} onClick={() => setAdding(true)}>New schedule</button>}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void runNow()}>Open the counts that are due now</button>
          </div>
        ) : null}
      </div>
      <Message notice={notice} />
      {adding ? (
        <form className="space-y-3 rounded-xl border border-line bg-surface-sunken p-3" aria-label="New count schedule" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field id={`${uid}-name`} label="Name"><input id={`${uid}-name`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={fieldClass} autoComplete="off" required /></Field>
            <ChoicePicker label="Place" source="stock-locations" choice={place} onChoice={(c) => { setPlace(c); setScope(null); }} placeholder="Where the stock is" required />
            <ChoicePicker key={place?.id ?? 'none'} label="Only this aisle or bin" source="stock-bins" filters={place === null ? {} : { location: place.id }} choice={scope} onChoice={setScope} placeholder="Whole place" clearable />
            <ChoicePicker label="Only products that sell" source="stock-speed-classes" choice={speed} onChoice={setSpeed} placeholder="Every speed" clearable />
            <Field id={`${uid}-every`} label="Repeat every (days)"><input id={`${uid}-every`} value={every} inputMode="numeric" onChange={(e) => setEvery(e.target.value)} className={fieldClass} autoComplete="off" /></Field>
            <Field id={`${uid}-first`} label="First count on"><input id={`${uid}-first`} type="date" value={first} onChange={(e) => setFirst(e.target.value)} className={fieldClass} /></Field>
            <label className="flex min-h-10 items-center gap-2 text-sm text-fg"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} />Blind count</label>
            <label className="flex min-h-10 items-center gap-2 text-sm text-fg"><input type="checkbox" checked={two} onChange={(e) => setTwo(e.target.checked)} />Two people count it</label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryClass} disabled={busy || place === null || name.trim() === ''}>{busy ? 'Saving…' : 'Save the schedule'}</button>
            <button type="button" className={buttonClass} onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      ) : null}
      {body}
    </section>
  );
}
