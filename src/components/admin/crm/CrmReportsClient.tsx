'use client';

import { useMoney } from '@/components/company-currency';
import { use, useEffect, useId, useState } from 'react';
import { crmReportAction } from '@/server/domains/crm/report-actions';
import type { CrmReport } from '@/server/domains/crm/reports';
import { Field, LoadFailed, PageHeader, attempt, buttonClass, cardClass, fieldClass } from '@/components/ui/screen-kit';
import { percentOf } from '@/lib/crm-reports';

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

export function CrmReportsClient({ firstPage }: { firstPage: ReturnType<typeof crmReportAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Report first={first.data} />;
}

function Figure({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className={cardClass}>
      <p className="text-xs text-fg-muted">{label}</p>
      <p className="text-xl font-bold text-fg-strong tabular-nums">{value}</p>
      {note === null || note === undefined ? null : <p className="text-xs text-fg-muted">{note}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="text-base font-bold text-fg-strong">{title}</h2>
      {children}
    </section>
  );
}

function Breakdown({ label, rows }: { label: string; rows: { name: string; cells: string[] }[] }) {
  if (rows.length === 0) return null;
  return (
    <ul aria-label={label} className="divide-y divide-line rounded-lg border border-line text-sm">
      {rows.map((r) => (
        <li key={r.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"><span className="font-medium">{r.name}</span><span className="tabular-nums text-fg-muted">{r.cells.join(' · ')}</span></li>
      ))}
    </ul>
  );
}

function Report({ first }: { first: CrmReport }) {
  const kes = useMoney();
  const uid = useId();
  const [report, setReport] = useState(first);
  const [from, setFrom] = useState(first.period.from);
  const [to, setTo] = useState(first.period.to);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState({ from: first.period.from, to: first.period.to });
  useEffect(() => {
    if (asked.from === report.period.from && asked.to === report.period.to) return;
    let current = true;
    void attempt(crmReportAction(asked)).then((r) => {
      if (!current) return;
      if (r.ok) {
        setReport(r.data);
        setError(null);
      } else setError(r.error);
    });
    return () => {
      current = false;
    };
  }, [asked, report.period.from, report.period.to]);
  const r = report;
  const won = percentOf(r.deals.won, r.deals.won + r.deals.lost);
  const converted = percentOf(r.leads.converted, r.leads.created);
  return (
    <div className="w-full space-y-6">
      <PageHeader title="Reports" intro="What the CRM did over the days you choose." />
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" aria-label="Period" onSubmit={(e) => { e.preventDefault(); setAsked({ from, to }); }}>
        <Field id={`${uid}-f`} label="From"><input id={`${uid}-f`} type="date" className={fieldClass} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id={`${uid}-t`} label="To"><input id={`${uid}-t`} type="date" className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <div><button type="submit" className={buttonClass}>Show</button></div>
      </form>
      {error === null ? null : <p role="alert" className="text-sm text-red-700">{error}</p>}
      <Section title="Leads">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="New leads" value={whole(r.leads.created)} />
          <Figure label="Became customers" value={whole(r.leads.converted)} note={converted === null ? null : `${String(converted)}% of the new leads`} />
          <Figure label="Not taken further" value={whole(r.leads.disqualified)} />
        </div>
        <Breakdown label="Leads by source" rows={r.leads.bySource.map((s) => ({ name: s.name, cells: [`${whole(s.created)} new`, `${whole(s.converted)} became customers`] }))} />
      </Section>
      <Section title="Deals">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Opened" value={whole(r.deals.opened)} />
          <Figure label="Won" value={whole(r.deals.won)} note={kes(r.deals.wonValue)} />
          <Figure label="Lost" value={whole(r.deals.lost)} note={kes(r.deals.lostValue)} />
          <Figure label="Open now" value={whole(r.deals.openCount)} note={kes(r.deals.openValue)} />
          {won === null ? null : <Figure label="Won of those closed" value={`${String(won)}%`} />}
        </div>
        <Breakdown label="Open deals by stage" rows={r.deals.byStage.map((s) => ({ name: s.name, cells: [`${whole(s.count)} deals`, kes(s.value)] }))} />
      </Section>
      <Section title="Cases">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Opened" value={whole(r.cases.opened)} />
          <Figure label="Resolved" value={whole(r.cases.resolved)} note={r.cases.hoursToResolve === null ? null : `${whole(r.cases.hoursToResolve)} hours on average from opening`} />
          <Figure label="Open now" value={whole(r.cases.openNow)} />
          <Figure label="Went past their service time" value={whole(r.cases.pastTime)} />
        </div>
        <Breakdown label="Cases by type" rows={r.cases.byType.map((s) => ({ name: s.name, cells: [`${whole(s.opened)} opened`] }))} />
      </Section>
      <Section title="Messages, campaigns and surveys">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Messages received" value={whole(r.messages.received)} />
          <Figure label="Messages sent" value={whole(r.messages.sent)} />
          <Figure label="Campaigns sent" value={whole(r.campaigns.launched)} note={`${whole(r.campaigns.sent)} delivered, ${whole(r.campaigns.failed + r.campaigns.skipped)} not reached`} />
          <Figure label="Survey answers" value={whole(r.surveys.answered)} note={r.surveys.averagePercent === null ? null : `${String(r.surveys.averagePercent)}% on average`} />
          <Figure label="Follow-ups done" value={whole(r.activities.done)} />
          <Figure label="Follow-ups overdue now" value={whole(r.activities.overdue)} />
        </div>
      </Section>
    </div>
  );
}
