'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useId, useState } from 'react';
import { binReportAction, binReportCsvAction } from '@/server/domains/stock/bin-actions';
import type { BinReport } from '@/server/domains/stock/bin-reports';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { BIN_REPORT_CODES, BIN_REPORT_WORDS, type BinReportCode } from '@/lib/bins-report-words';
import type { Choice } from '@/lib/payment-options';

/** What each report may be narrowed by: a period, a way to group it, a batch number. */
const USES: Record<BinReportCode, { period?: boolean; groups?: [string, string][]; initial?: string; lot?: boolean }> = {
  stock_by_bin: { groups: [['bin', 'Each bin'], ['zone', 'Each zone'], ['class', 'Each storage class']] },
  expiry_ageing: {},
  bin_utilisation: {},
  put_away_performance: { period: true },
  pick_performance: { period: true },
  count_accuracy: { period: true, groups: [['bin', 'Each bin'], ['person', 'Each counter'], ['product', 'Each product']] },
  slotting: { period: true },
  shrinkage: { period: true },
  lot_trace: { lot: true },
  putaway_overrides: { period: true },
  bin_ledger: { period: true },
  unsellable_stock: {},
  idle_stock: { groups: [['60', 'Not moved in 60 days'], ['90', 'Not moved in 90 days'], ['180', 'Not moved in 180 days'], ['365', 'Not moved in a year']], initial: '90' },
  job_lists: { period: true, groups: [['all', 'All lists'], ['open', 'Open lists only']] },
};

const cellText = (v: string | number | null, kind: string): string => {
  if (v === null) return '';
  if (typeof v === 'string') return v;
  return kind === 'money' ? v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString('en', { maximumFractionDigits: 3 });
};

/** The warehouse reports: pick one, narrow it, read it here or take it as a spreadsheet. Each answers one question and adds up to the ledgers it reads. */
export function BinReportsClient({ initial = 'stock_by_bin' }: { initial?: BinReportCode }) {
  const uid = useId();
  const [code, setCode] = useState<BinReportCode>(initial);
  const [place, setPlace] = useState<Choice | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [group, setGroup] = useState('');
  const [lotCode, setLotCode] = useState('');
  const [report, setReport] = useState<BinReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const uses = USES[code];
  // What is pressed is what is asked for: left alone, the report's own starting choice.
  const chosen = group === '' ? (uses.initial ?? uses.groups?.[0]?.[0] ?? '') : group;
  const input = { locationId: place?.id ?? '', from, to, group: chosen, lotCode };

  const run = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(binReportAction(code, input));
    setBusy(false);
    if (!res.ok) {
      setReport(null);
      setNotice({ kind: 'error', text: res.error });
    } else setReport(res.data.report);
  };
  const download = async () => {
    setBusy(true);
    const res = await attempt(binReportCsvAction(code, input));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    const url = URL.createObjectURL(new Blob([res.data.content], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = res.data.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full space-y-5">
      <PageHeader title="Warehouse reports" intro="What is in each bin, what is about to expire, how the floor is working and where a batch went." />
      <Message notice={notice} />
      <nav aria-label="Reports" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7">
        {BIN_REPORT_CODES.map((c) => (
          <button key={c} type="button" aria-current={code === c} onClick={() => { setCode(c); setReport(null); setGroup(''); }} className={`min-h-11 rounded-xl border px-3 py-2 text-left text-sm font-semibold ${code === c ? 'border-indigo-500 bg-indigo-500/10 text-fg-strong' : 'border-line bg-surface-raised text-fg hover:bg-hover'}`}>
            {BIN_REPORT_WORDS[c].title}
          </button>
        ))}
      </nav>
      <div className="space-y-4">
          <form className={`${cardClass} space-y-3`} aria-label="Narrow the report" onSubmit={(e) => { e.preventDefault(); void run(); }}>
            <div>
              <h2 className="text-base font-bold text-fg-strong">{BIN_REPORT_WORDS[code].title}</h2>
              <p className="text-sm text-fg-muted">{BIN_REPORT_WORDS[code].question}</p>
            </div>
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {uses.lot === true ? null : <ChoicePicker label="Place" source="stock-locations" choice={place} onChoice={setPlace} placeholder="Every place" clearable />}
              {uses.period === true ? (
                <>
                  <Field id={`${uid}-from`} label="From"><input id={`${uid}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldClass} /></Field>
                  <Field id={`${uid}-to`} label="To"><input id={`${uid}-to`} type="date" value={to} onChange={(e) => setTo(e.target.value)} className={fieldClass} /></Field>
                </>
              ) : null}
              {uses.groups === undefined ? null : (
                <fieldset className="space-y-1 lg:col-span-2">
                  <legend className="text-xs font-semibold text-fg">Show</legend>
                  <div className="flex flex-wrap gap-2">
                    {uses.groups.map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={chosen === id} className={chosen === id ? primaryClass : buttonClass} onClick={() => setGroup(id)}>{label}</button>
                    ))}
                  </div>
                </fieldset>
              )}
              {uses.lot === true ? <Field id={`${uid}-lot`} label="Batch number"><input id={`${uid}-lot`} value={lotCode} onChange={(e) => setLotCode(e.target.value)} className={fieldClass} maxLength={60} autoComplete="off" required /></Field> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className={primaryClass} disabled={busy}>{busy ? 'Working…' : 'Show the report'}</button>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void download()}>Download as a spreadsheet</button>
              {uses.period === true ? <p className="text-xs text-fg-muted">Left empty, the period is the last 30 days.</p> : null}
            </div>
          </form>
          {report === null ? null : <ReportTable report={report} />}
      </div>
    </div>
  );
}

function ReportTable({ report }: { report: BinReport }) {
  if (report.rows.length === 0 && report.totals === null) {
    return (
      <section className={`${cardClass} space-y-2`} aria-label={report.title}>
        <p className="text-sm text-fg-muted">Nothing to show for this.</p>
        {report.notes.map((n) => <p key={n} className="text-xs text-fg-muted">{n}</p>)}
      </section>
    );
  }
  const cols = report.columns;
  const grid = { gridTemplateColumns: `repeat(${String(cols.length)}, minmax(0, 1fr))` };
  return (
    <section className={`${cardClass} space-y-3`} aria-label={report.title}>
      <div role="table" aria-label={report.title} className="overflow-hidden rounded-xl border border-line">
        <div role="row" className="hidden gap-x-3 border-b border-line bg-surface-sunken/60 px-3 py-2 text-xs font-semibold text-fg-muted lg:grid" style={grid}>
          {cols.map((c) => <span key={c.key} role="columnheader" className={c.kind === 'text' ? '' : 'text-right'}>{c.label}</span>)}
        </div>
        {report.rows.map((r) => (
          <div key={cols.map((c) => String(r[c.key] ?? '')).join('|')} role="row" className="grid grid-cols-1 gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 text-sm lg:items-center lg:[grid-template-columns:var(--cols)]" style={{ ['--cols' as string]: grid.gridTemplateColumns }}>
            {cols.map((c) => {
              const v = r[c.key] ?? null;
              if (v === null || v === '') return <span key={c.key} role="cell" className="hidden lg:block" />;
              return (
                <span key={c.key} role="cell" className={`min-w-0 break-words ${c.kind === 'text' ? '' : 'tabular-nums lg:text-right'}`}>
                  <span className="text-xs text-fg-muted lg:hidden">{c.label}: </span>{cellText(v, c.kind)}
                </span>
              );
            })}
          </div>
        ))}
        {report.totals === null ? null : (
          <div role="row" className="grid grid-cols-1 gap-x-3 bg-surface-sunken/60 px-3 py-2 text-sm font-semibold text-fg-strong lg:[grid-template-columns:var(--cols)]" style={{ ['--cols' as string]: grid.gridTemplateColumns }}>
            {cols.map((c) => {
              const v = report.totals?.[c.key] ?? null;
              if (v === null) return <span key={c.key} role="cell" className="hidden lg:block" />;
              return <span key={c.key} role="cell" className={`min-w-0 break-words ${c.kind === 'text' ? '' : 'tabular-nums lg:text-right'}`}><span className="text-xs font-normal text-fg-muted lg:hidden">{c.label}: </span>{cellText(v, c.kind)}</span>;
            })}
          </div>
        )}
      </div>
      {report.truncated ? <LiveRegion as="p" kind="status" className="text-sm text-amber-700">Only the first rows are shown. Narrow the report, or download the spreadsheet for more.</LiveRegion> : null}
      {report.notes.map((n) => <p key={n} className="text-xs text-fg-muted">{n}</p>)}
    </section>
  );
}
