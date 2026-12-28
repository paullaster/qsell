'use client';

import { use, useId, useState } from 'react';
import { complianceAction } from '@/server/domains/crm/sla-actions';
import { Field, LoadFailed, Message, PageHeader, attempt, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { FigureTiles } from '@/components/ui/data-list/ListParts';

type Loaded = Extract<Awaited<ReturnType<typeof complianceAction>>, { ok: true }>['data'];

export function SlaReportClient({ firstPromise }: { firstPromise: ReturnType<typeof complianceAction> }) {
  const res = use(firstPromise);
  return res.ok ? <Body initial={res.data} /> : <LoadFailed error={res.error} />;
}

const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const share = (part: number, whole_: number): string => (whole_ === 0 ? '' : `${String(Math.round((part * 100) / whole_))}%`);

function Body({ initial }: { initial: Loaded }) {
  const uid = useId();
  const [data, setData] = useState(initial);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const run = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(complianceAction({ from, to }));
    setBusy(false);
    if (r.ok) setData(r.data);
    else setNotice({ kind: 'error', text: r.error });
  };
  const total = data.byKind.reduce((n, r) => n + r.started, 0);
  const inTime = data.byKind.reduce((n, r) => n + r.metInTime, 0);
  const late = data.byKind.reduce((n, r) => n + r.metLate, 0);
  const missed = data.byKind.reduce((n, r) => n + r.breachedOpen, 0);
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Service times" intro="How often the times promised on cases were kept." />
      <Message notice={notice} />
      <form className={`${cardClass} flex flex-wrap items-end gap-3`} aria-label="Choose the period" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <Field id={`${uid}-f`} label="From"><input id={`${uid}-f`} className={fieldClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id={`${uid}-t`} label="To"><input id={`${uid}-t`} className={fieldClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Working…' : 'Show'}</button>
      </form>
      <FigureTiles
        label="Figures for the period"
        tiles={[
          { key: 'started', title: 'Times promised', body: <span className="text-2xl font-bold tabular-nums">{whole(total)}</span> },
          { key: 'intime', title: 'Kept in time', body: <><span className="text-2xl font-bold tabular-nums">{whole(inTime)}</span><span className="block text-xs text-fg-muted">{share(inTime, total)}</span></> },
          { key: 'late', title: 'Met late', body: <span className="text-2xl font-bold tabular-nums">{whole(late)}</span> },
          { key: 'missed', title: 'Up and not met', ...(missed > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{whole(missed)}</span> },
        ]}
      />
      {total === 0 ? <p className="text-sm text-fg-muted">No case carried a service time in this period.</p> : (
        <div className="grid gap-5 lg:grid-cols-2">
          <ReportTable title="By time" rows={data.byKind} />
          <ReportTable title="By queue" rows={data.byQueue} />
        </div>
      )}
    </div>
  );
}

function ReportTable({ title, rows }: { title: string; rows: Loaded['byKind'] }) {
  return (
    <section className={`${cardClass} space-y-2`} aria-label={title}>
      <h2 className="text-base font-bold text-fg-strong">{title}</h2>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.label} className="rounded-lg border border-line px-3 py-2 text-sm">
            <span className="block font-semibold">{r.label}</span>
            <span className="block tabular-nums text-fg-muted">{whole(r.started)} promised: {whole(r.metInTime)} in time, {whole(r.metLate)} late, {whole(r.breachedOpen)} up and not met, {whole(r.running)} still running{r.averageMinutes === null ? '' : `. Took ${whole(r.averageMinutes)} working minutes on average.`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
