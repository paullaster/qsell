'use client';

import { Tell } from '@/components/feedback/Tell';
import { use, useState } from 'react';
import { supplierStatementAction, supplierStatementDownloadAction } from '@/server/domains/vendors/payment-actions';
import { DataList } from '@/components/ui/data-list/DataList';
import { FigureTiles, QuickViews } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, attempt, buttonClass, fieldClass, type Notice } from '@/components/ui/screen-kit';
import { downloadCsv, downloadPdfBase64 } from '@/lib/downloadPdf';
import { statementDate, statementPeriodText } from '@/lib/customer-statement';
import { statementPeriods, type SupplierStatementLine } from '@/lib/vendor-statement';

type Answer = Awaited<ReturnType<typeof supplierStatementAction>>;
type Data = Extract<Answer, { ok: true }>['data'];
const PAGE = 50;

/** The first answer comes with the page; every change of period or currency asks the server again. */
export function SupplierStatement({ vendorId, today, initialPromise, initialPeriod = 'year', title = 'Supplier statement' }: { vendorId: string; today: string; initialPromise: Promise<Answer>; initialPeriod?: string; title?: string }) {
  const first = use(initialPromise);
  const periods = statementPeriods(today);
  const start = periods.find((p) => p.id === initialPeriod) ?? periods[0];
  const [period, setPeriod] = useState(start?.id ?? 'year');
  const [from, setFrom] = useState(start?.from ?? '');
  const [to, setTo] = useState(start?.to ?? '');
  const [currency, setCurrency] = useState(first.ok ? first.data.statement.currency : '');
  const [data, setData] = useState<Data | null>(first.ok ? first.data : null);
  const [busy, setBusy] = useState(false);
  const [download, setDownload] = useState<'pdf' | 'csv' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [newestFirst, setNewestFirst] = useState(true);
  const [shown, setShown] = useState(PAGE);

  if (!first.ok) return <LoadFailed error={first.error} />;
  if (data === null) return null;

  const load = async (next: { from: string; to: string; currency: string }) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(supplierStatementAction(vendorId, { from: next.from, to: next.to, currency: next.currency }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setData(res.data);
    setShown(PAGE);
  };
  const choosePeriod = (id: string) => {
    const p = periods.find((x) => x.id === id);
    if (p === undefined) return;
    setPeriod(id);
    setFrom(p.from);
    setTo(p.to);
    void load({ from: p.from, to: p.to, currency });
  };
  const custom = (nextFrom: string, nextTo: string) => {
    setPeriod('custom');
    setFrom(nextFrom);
    setTo(nextTo);
    if ((nextFrom === '' || /^\d{4}-\d{2}-\d{2}$/.test(nextFrom)) && (nextTo === '' || /^\d{4}-\d{2}-\d{2}$/.test(nextTo))) void load({ from: nextFrom, to: nextTo, currency });
  };
  const chooseCurrency = (c: string) => {
    setCurrency(c);
    void load({ from, to, currency: c });
  };
  const save = async (format: 'pdf' | 'csv') => {
    setDownload(format);
    const res = await attempt(supplierStatementDownloadAction(format, vendorId, { from, to, currency }));
    setDownload(null);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    if (res.data.format === 'csv') downloadCsv(res.data.content, res.data.fileName);
    else downloadPdfBase64(res.data.contentBase64, res.data.fileName);
  };

  const s = data.statement;
  const lines = newestFirst ? [...s.lines].reverse() : s.lines;
  const page = lines.slice(0, shown);
  const owedNow = Number(s.closingBalance) < 0 ? `${s.closingBalance} (in our favour)` : s.closingBalance;
  const big = (v: string) => <span className="text-2xl font-bold tabular-nums">{v}</span>;

  return (
    <section aria-label={title} className="space-y-4 rounded-2xl border border-line bg-surface-raised p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-fg-strong">{title}</h3>
          <p className="text-xs text-fg-muted">{statementPeriodText(s.from, s.to)}{s.currency === '' ? '' : ` · ${s.currency}`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={download !== null || busy} onClick={() => void save('pdf')}>{download === 'pdf' ? 'Preparing…' : 'PDF'}</button>
          <button type="button" className={buttonClass} disabled={download !== null || busy} onClick={() => void save('csv')}>{download === 'csv' ? 'Preparing…' : 'CSV (opens in Excel)'}</button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <QuickViews views={[...periods.map((p) => ({ id: p.id, label: p.label })), ...(period === 'custom' ? [{ id: 'custom', label: 'Chosen dates' }] : [])]} active={period} onPick={choosePeriod} />
        <label className="text-xs font-semibold text-fg-muted">From<input type="date" value={from} onChange={(e) => custom(e.target.value, to)} className={`${fieldClass} mt-1 block`} /></label>
        <label className="text-xs font-semibold text-fg-muted">To<input type="date" value={to} onChange={(e) => custom(from, e.target.value)} className={`${fieldClass} mt-1 block`} /></label>
      </div>
      {data.currencies.length < 2 ? null : <QuickViews views={data.currencies.map((c) => ({ id: c, label: c }))} active={s.currency} onPick={chooseCurrency} />}
      <Message notice={notice} />

      <div className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={busy}>
        <FigureTiles
          label="The statement in figures"
          tiles={[
            { key: 'open', title: 'Balance brought forward', body: big(s.openingBalance) },
            { key: 'charges', title: 'Invoices and other charges', body: big(s.totalCharges) },
            { key: 'payments', title: 'Payments and credits', body: big(s.totalPayments) },
            { key: 'close', title: 'Closing balance owed', body: big(owedNow), tone: Number(s.closingBalance) > 0 ? 'warn' : undefined },
          ]}
        />
        {s.ageing.every((b) => Number(b.amount) === 0) ? null : (
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label={`Open invoices by how late they are, as at ${statementDate(s.statementDate)}`}>
            {s.ageing.map((b) => (
              <div key={b.label} className="rounded-lg border border-line p-3">
                <dt className="text-xs text-fg-muted">{b.label}</dt>
                <dd className="font-semibold tabular-nums text-fg-strong">{b.amount}{b.count === 0 ? '' : <span className="ml-1 text-xs font-normal text-fg-muted">({b.count})</span>}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {data.truncated ? <Tell kind="error" title={`This period has ${data.count} transactions, too many to list. The figures above are complete. Choose a shorter period to see and download the transactions.`} /> : null}
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-fg-strong">Transactions</h4>
        {s.lines.length < 2 ? null : <button type="button" className="min-h-10 cursor-pointer rounded-lg px-3 text-xs font-semibold text-indigo-600 hover:bg-hover" onClick={() => setNewestFirst((v) => !v)} aria-label={newestFirst ? 'Showing newest first. Show oldest first' : 'Showing oldest first. Show newest first'}>{newestFirst ? 'Newest first' : 'Oldest first'}</button>}
      </div>
      <DataList
        label="Transactions"
        rows={page}
        rowKey={(l) => l.id}
        empty={data.truncated ? '' : 'There are no transactions in this period.'}
        onMore={lines.length > shown ? () => setShown((n) => n + PAGE) : undefined}
        columns={[
          { id: 'date', header: 'Date', width: 'w-[11%]', card: 'subtitle', cell: (l: SupplierStatementLine) => statementDate(l.date) },
          { id: 'doc', header: 'Document', card: 'title', cell: (l) => <span><span className="font-semibold">{l.kind} {l.document}</span>{l.theirNumber === '' ? null : <span className="block text-xs text-fg-muted">Their number {l.theirNumber}</span>}</span> },
          { id: 'details', header: 'Details', width: 'w-[16%]', card: 'detail', cell: (l) => l.description },
          { id: 'due', header: 'Due', width: 'w-[10%]', card: 'detail', cell: (l) => (l.dueDate === null ? null : statementDate(l.dueDate)) },
          { id: 'charge', header: 'Charges', width: 'w-[9%]', align: 'right', card: 'detail', cell: (l) => l.charge },
          { id: 'payment', header: 'Payments', width: 'w-[9%]', align: 'right', card: 'detail', cell: (l) => l.payment },
          { id: 'open', header: 'Still open', width: 'w-[9%]', align: 'right', card: 'detail', cell: (l) => l.open },
          { id: 'balance', header: 'Balance owed', width: 'w-[12%]', align: 'right', card: 'end', cell: (l) => <span className="font-semibold tabular-nums">{l.balance}</span> },
        ]}
      />
      {s.lines.length === 0 || data.truncated ? null : <p className="text-xs text-fg-muted">Each line shows what was owed after it. The PDF and CSV run from the oldest to the newest and end on the closing balance owed.</p>}
      {Number(s.closingBalance) === 0 && s.lines.length === 0 ? <Chip tone="gray">Nothing owed</Chip> : null}
    </section>
  );
}
