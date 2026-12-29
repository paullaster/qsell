'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useCompanyCurrency } from '@/components/company-currency';
import { use, useId, useState } from 'react';
import { vanReportAction, vanReportCsvAction } from '@/server/domains/van-sales/actions';
import type { VanReport } from '@/server/domains/van-sales/report';
import { Field, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { GROUP_WORDS, REPORT_GROUPS, type ReportGroup, type ReportRow } from '@/lib/van-sales/report';

type Loaded = Awaited<ReturnType<typeof vanReportAction>>;

const kes = (n: number): string => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number | null): string => (n === null ? 'none' : `${String(n)}%`);
const money = (n: number | null): string => (n === null ? 'none' : kes(n));

export function VanReportClient({ firstPromise }: { firstPromise: ReturnType<typeof vanReportAction> }) {
  const res: Loaded = use(firstPromise);
  return res.ok ? <Body first={res.data} /> : <LoadFailed error={res.error} />;
}

function Body({ first }: { first: VanReport }) {
  const uid = useId();
  const [report, setReport] = useState(first);
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  const [group, setGroup] = useState<ReportGroup>(first.group);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const run = async () => {
    setBusy(true);
    setNotice(null);
    const r = await attempt(vanReportAction({ from, to, group }));
    setBusy(false);
    if (r.ok) setReport(r.data);
    else setNotice({ kind: 'error', text: r.error });
  };
  const download = async () => {
    setNotice(null);
    const r = await attempt(vanReportCsvAction({ from: report.from, to: report.to, group: report.group }));
    if (!r.ok) {
      setNotice({ kind: 'error', text: r.error });
      return;
    }
    const url = URL.createObjectURL(new Blob([r.data.text], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = r.data.name;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Van sales report" intro="What the vans and the reps sold, ordered, collected and brought back, for the days that went out in the period." />
      <form aria-label="Period" className={`${cardClass} flex flex-wrap items-end gap-3`} onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <Field id={`${uid}-from`} label="From"><input id={`${uid}-from`} type="date" className={fieldClass} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field id={`${uid}-to`} label="To"><input id={`${uid}-to`} type="date" className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <div role="group" aria-label="Group by" className="flex flex-wrap gap-2">
          {REPORT_GROUPS.map((g) => <button key={g} type="button" aria-pressed={group === g} className={`${group === g ? primaryClass : buttonClass} min-h-11`} onClick={() => setGroup(g)}>{GROUP_WORDS[g]}</button>)}
        </div>
        <button type="submit" className={`${primaryClass} min-h-11`} disabled={busy}>{busy ? 'Working…' : 'Show'}</button>
      </form>
      <Message notice={notice} />
      {report.truncated ? <LiveRegion as="p" kind="status" className="text-sm text-amber-700">The period has more days than one report holds, so the latest are left out. Choose a shorter period.</LiveRegion> : null}
      {report.rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface-raised p-6 text-center text-sm text-fg-muted" data-testid="report-empty">No van went out in this period.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-fg-muted">{report.from} to {report.to}, by {GROUP_WORDS[report.group].toLowerCase()}</p>
            <button type="button" className={`${buttonClass} min-h-11`} onClick={() => void download()}>Download as CSV</button>
          </div>
          <Cards report={report} />
          <Table report={report} />
        </>
      )}
    </div>
  );
}

function Cards({ report }: { report: VanReport }) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const all = report.totals === null ? report.rows : [...report.rows, { ...report.totals, label: 'Total' }];
  return (
    <ul className="space-y-3 md:hidden" aria-label="Report rows">
      {all.map((r) => (
        <li key={r.key + r.label} className={`${cardClass} space-y-2`} data-testid="report-card">
          <p className="text-base font-bold text-fg-strong">{r.label}</p>
          <p className="text-2xl font-bold text-fg-strong">{companyCurrency} {kes(r.totalValue)}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <Stat label="Days" value={String(r.days)} />
            <Stat label="Strike rate" value={pct(r.strikeRate)} />
            <Stat label="Visits made" value={`${String(r.visitsMade)} of ${String(r.visitsPlanned)}`} />
            <Stat label="Average drop" value={money(r.dropSize)} />
            <Stat label="Collected" value={kes(r.collections)} />
            <Stat label="Taken back" value={kes(r.returns)} />
            <Stat label="Stock short" value={kes(r.stockShortValue)} />
            <Stat label="Till difference" value={money(r.cashVariance)} />
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-fg-muted">{label}</dt><dd className="font-semibold text-fg-strong">{value}</dd></div>;
}

const HEADS: { label: string; of: (r: ReportRow) => string; right?: boolean }[] = [
  { label: 'Days', of: (r) => String(r.days), right: true },
  { label: 'Visits made', of: (r) => `${String(r.visitsMade)} of ${String(r.visitsPlanned)}`, right: true },
  { label: 'Strike rate', of: (r) => pct(r.strikeRate), right: true },
  { label: 'Cash and M-Pesa', of: (r) => kes(r.cashSales), right: true },
  { label: 'On account', of: (r) => kes(r.creditSales), right: true },
  { label: 'Orders taken', of: (r) => `${String(r.ordersTaken)} (${kes(r.orderValue)})`, right: true },
  { label: 'Total', of: (r) => kes(r.totalValue), right: true },
  { label: 'Average drop', of: (r) => money(r.dropSize), right: true },
  { label: 'Lines per call', of: (r) => (r.linesPerCall === null ? 'none' : String(r.linesPerCall)), right: true },
  { label: 'Collected', of: (r) => kes(r.collections), right: true },
  { label: 'Taken back', of: (r) => kes(r.returns), right: true },
  { label: 'Stock short', of: (r) => kes(r.stockShortValue), right: true },
  { label: 'Till difference', of: (r) => money(r.cashVariance), right: true },
];

function Table({ report }: { report: VanReport }) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border border-line md:block">
      <table className="w-full text-sm" aria-label="Van sales report">
        <thead className="bg-surface-sunken text-left text-xs text-fg-muted">
          <tr>
            <th scope="col" className="px-3 py-2">{GROUP_WORDS[report.group]}</th>
            {HEADS.map((h) => <th key={h.label} scope="col" className="px-3 py-2 text-right">{h.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {report.rows.map((r) => (
            <tr key={r.key} className="border-t border-line" data-testid="report-row">
              <th scope="row" className="px-3 py-2 text-left font-semibold text-fg-strong">{r.label}</th>
              {HEADS.map((h) => <td key={h.label} className="px-3 py-2 text-right tabular-nums">{h.of(r)}</td>)}
            </tr>
          ))}
        </tbody>
        {report.totals === null ? null : (
          <tfoot>
            <tr className="border-t-2 border-line bg-surface-sunken font-bold" data-testid="report-total">
              <th scope="row" className="px-3 py-2 text-left">Total</th>
              {HEADS.map((h) => <td key={h.label} className="px-3 py-2 text-right tabular-nums">{report.totals === null ? '' : h.of(report.totals)}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
