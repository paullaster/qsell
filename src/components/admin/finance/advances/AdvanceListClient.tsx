'use client';

import Link from 'next/link';
import { use, useEffect, useId, useRef, useState } from 'react';
import { advanceListAction, advanceTotalsAction } from '@/server/domains/finance/advances/advance-actions';
import { ADVANCE_KIND, ADVANCE_VIEWS, actionsFor, EMPTY_ADVANCE_FILTER, advanceFilterQuery, advanceNarrowedBy, isLate, leftOf, statusWords, type AdvanceFilter, type AdvanceKind } from '@/lib/advance-payment';
import { DataList } from '@/components/ui/data-list/DataList';
import { ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { Chip, Field, LoadFailed, Message, PageHeader, attempt, buttonClass, fieldClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { dayOf } from '@/lib/business-time-format';
import { AdvanceSteps, STEP_DONE, runStep, type TakeStep } from './AdvanceSteps';

type Answer = Awaited<ReturnType<typeof advanceListAction>>;
type Data = Extract<Answer, { ok: true }>['data'];
type Totals = Extract<Awaited<ReturnType<typeof advanceTotalsAction>>, { ok: true }>['data'];

export function AdvanceListClient({ initialPromise, today }: { initialPromise: Promise<Answer>; today: string }) {
  const res = use(initialPromise);
  return res.ok ? <ListView first={res.data} today={today} /> : <LoadFailed error={res.error} />;
}

const KINDS: readonly { value: '' | AdvanceKind; label: string }[] = [
  { value: '', label: 'Any' },
  { value: 'supplier', label: 'Supplier' },
  { value: 'salary', label: 'Salary' },
  { value: 'expense', label: 'Expense' },
];

const emptyWords = (f: AdvanceFilter, all: number): string => {
  if (f.search !== '' || advanceNarrowedBy(f) > 0) return 'No advance payment matches.';
  if (all === 0) return 'No advance payment has been written yet.';
  return f.view === 'approve' ? 'Nothing is waiting for approval.' : 'Nothing here.';
};

/** The advance payments, newest first, with the step each person may take on each row and nothing else. */
function ListView({ first, today }: { first: Data; today: string }) {
  const uid = useId();
  const [data, setData] = useState<Data>(first);
  const [filter, setFilter] = useState<AdvanceFilter>(EMPTY_ADVANCE_FILTER);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let current = true;
    void attempt(advanceTotalsAction({ ...filter })).then((res) => {
      if (current && res.ok) setTotals(res.data);
    });
    return () => {
      current = false;
    };
  }, [filter, data.rows.length]);

  const load = async (next: AdvanceFilter, append: boolean) => {
    setBusy(true);
    const res = await attempt(advanceListAction({ ...next, before: append ? data.next : null }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setNotice(null);
    setData((d) => (append ? { ...res.data, rows: [...d.rows, ...res.data.rows] } : res.data));
  };
  const change = (patch: Partial<AdvanceFilter>, wait = false) => {
    const next = { ...filter, ...patch };
    setFilter(next);
    if (timer.current !== null) clearTimeout(timer.current);
    if (wait) timer.current = setTimeout(() => void load(next, false), 300);
    else void load(next, false);
  };

  const take: TakeStep = async (id, step, reason) => {
    setBusy(true);
    const res = await attempt(runStep(id, step, reason));
    if (!res.ok) {
      setBusy(false);
      setNotice({ kind: 'error', text: res.error });
      return false;
    }
    await load(filter, false);
    setNotice({ kind: 'ok', text: STEP_DONE[step] });
    return true;
  };

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Advance payments"
        actions={
          <>
{data.can.export ? <ExportLinks base="/api/admin/advance-payments/export" query={advanceFilterQuery(filter)} testId="advance-download" /> : null}
            <Link href="/admin/settings/finance/advance-payments" className={buttonClass}>Advance settings</Link>
            {data.can.create ? <Link href="/admin/finance/advances/new" className={primaryClass}>New advance</Link> : null}
          </>
        }
      />
      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Advances', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : totals.count.toLocaleString('en-KE')}</span> },
          { key: 'amount', title: 'Amount', body: <span className="block space-y-0.5">{totals?.byCurrency.map((c) => <span key={c.currency} className="block text-sm tabular-nums"><span className="text-lg font-bold">{money(c.amount)}</span> <span className="text-fg-muted">{c.currency}</span></span>)}</span> },
          { key: 'left', title: 'Paid and not yet cleared', body: <span className="block space-y-0.5">{totals?.byCurrency.map((c) => <span key={c.currency} className="block text-sm tabular-nums"><span className="text-lg font-bold">{money(c.left)}</span> <span className="text-fg-muted">{c.currency}</span></span>)}</span> },
        ]}
      />
      <QuickViews views={ADVANCE_VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(data.counts[v.id])})` }))} active={filter.view} onPick={(v) => change({ view: ADVANCE_VIEWS.find((x) => x.id === v)?.id ?? 'all' })} />
      <FilterPanel
        search={filter.search}
        onSearch={(v) => change({ search: v }, true)}
        searchPlaceholder="Number, person, supplier or order"
        inUse={advanceNarrowedBy(filter)}
        onClear={() => change({ search: '', kind: '', from: '', to: '' })}
        more={
          <>
            <SegmentedChoice label="Kind" value={filter.kind} options={KINDS} onChange={(kind) => change({ kind })} />
            <Field id={`${uid}-from`} label="Written from"><input id={`${uid}-from`} type="date" value={filter.from} onChange={(e) => change({ from: e.target.value })} className={fieldClass} /></Field>
            <Field id={`${uid}-to`} label="Written up to"><input id={`${uid}-to`} type="date" value={filter.to} onChange={(e) => change({ to: e.target.value })} className={fieldClass} /></Field>
          </>
        }
      />
      <Message notice={notice} />
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Advance payments"
          rows={data.rows}
          rowKey={(r) => r.id}
          href={(r) => `/admin/finance/advances/${r.id}`}
          rowTone={(r) => (isLate(r, today) ? 'attention' : undefined)}
          empty={emptyWords(filter, data.counts.all)}
          onMore={data.next === null ? undefined : () => void load(filter, true)}
          moreBusy={busy}
          columns={[
            { id: 'number', header: 'Advance', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? r.source },
            { id: 'payee', header: 'Paid to', card: 'subtitle', cell: (r) => (r.kind === 'supplier' && r.source !== null ? <span>{r.payee}<span className="block text-xs text-fg-muted">Order {r.source}</span></span> : r.payee) },
            { id: 'kind', header: 'Kind', width: 'w-[11%]', cell: (r) => ADVANCE_KIND[r.kind] },
            { id: 'amount', header: 'Amount', width: 'w-[13%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.currency} {money(r.amount)}</span> },
            { id: 'left', header: 'Left', width: 'w-[10%]', align: 'right', cell: (r) => (r.status === 'paid' ? <span className="font-mono tabular-nums">{money(leftOf(r))}</span> : null) },
            { id: 'due', header: 'Account for by', width: 'w-[10%]', cell: (r) => (r.status === 'paid' && r.deadline !== null ? dayOf(r.deadline) : null) },
            { id: 'status', header: 'Status', width: 'w-[12%]', card: 'status', cell: (r) => { const s = statusWords(r); return <Chip tone={isLate(r, today) ? 'red' : s.tone}>{isLate(r, today) ? 'Overdue' : s.label}</Chip>; } },
            { id: 'steps', header: 'Next step', width: 'w-[16%]', card: 'detail', cell: (r) => (actionsFor(r, data.can, data.me).length === 0 ? null : (
              <div className="relative z-10">
                <AdvanceSteps id={r.id} facts={r} can={data.can} me={data.me} busy={busy} onStep={take} />
              </div>
            )) },
          ]}
        />
      </div>
    </div>
  );
}
