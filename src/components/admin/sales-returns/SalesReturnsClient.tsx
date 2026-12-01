'use client';

import Link from 'next/link';
import { Suspense, use, useEffect, useState } from 'react';
import { salesReturnsPageAction, salesReturnsTotalsAction } from '@/server/domains/returns/sales-returns-actions';
import type { SalesReturnRow, SalesReturnTotals } from '@/server/domains/returns/sales-returns-register';
import { CONDITION_WORDS, DISPOSITION_WORDS, GOODS_WORDS, REASON_WORDS, REFUND_WORDS, SALES_RETURN_KINDS, SALE_WORDS, type SalesReturnKind } from '@/lib/returns/sales-return-kinds';
import { Chip, LoadFailed, PageHeader, PageSkeleton, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { usePagedList } from '@/components/ui/usePagedList';
import { useDate } from '@/components/business-time';
import { orderHref } from '@/lib/order-links';

type FirstPage = Awaited<ReturnType<typeof salesReturnsPageAction>>;
type Status = 'all' | 'open' | 'finished';

const STATUSES: readonly { value: Status; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Still open' },
  { value: 'finished', label: 'Finished' },
];

const GOODS_TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { none: 'gray', awaiting_goods: 'amber', partially_confirmed: 'amber', confirmed: 'green', rejected: 'red' };
const REFUND_TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { credited: 'sky', refund_pending: 'amber', refund_approved: 'amber', completed: 'green' };

export function SalesReturnsClient({ kind, firstPromise }: { kind: SalesReturnKind; firstPromise: Promise<FirstPage> }) {
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <Suspense fallback={<PageSkeleton label="Loading the returns" />}>
        <Loaded kind={kind} firstPromise={firstPromise} />
      </Suspense>
    </div>
  );
}

function Loaded({ kind, firstPromise }: { kind: SalesReturnKind; firstPromise: Promise<FirstPage> }) {
  const first = use(firstPromise);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Body kind={kind} first={first} />;
}

const money = (currency: string, amount: number): string => `${currency} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Body({ kind, first }: { kind: SalesReturnKind; first: Extract<FirstPage, { ok: true }> }) {
  const date = useDate();
  const [typed, setTyped] = useState('');
  const query = useDebouncedValue(typed, 300);
  const [status, setStatus] = useState<Status>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [totals, setTotals] = useState<SalesReturnTotals | null>(null);
  const filters = { kind, query, status, from, to };
  const list = usePagedList<SalesReturnRow, typeof filters>({
    filters,
    initialPage: { ok: true, data: first.data },
    load: async (f, cursor) => await salesReturnsPageAction({ ...f, cursor }),
  });
  useEffect(() => {
    let live = true;
    void salesReturnsTotalsAction({ kind, query, status, from, to }).then((r) => {
      if (live) setTotals(r.ok ? r.data : null);
    });
    return () => {
      live = false;
    };
  }, [kind, query, status, from, to]);
  const empty = list.phase !== 'loading' && list.phase !== 'error' && list.rows.length === 0;
  const narrowed = query !== '' || status !== 'all' || from !== '' || to !== '';
  return (
    <>
      <PageHeader title={SALES_RETURN_KINDS[kind].title} intro="Each return is a credit note. Beside it: whether the goods are back, what state they were in, and where the refund stands." />
      <nav aria-label="Kinds of sales returns" className="flex flex-wrap gap-2">
        {(Object.keys(SALES_RETURN_KINDS) as SalesReturnKind[]).map((k) => (
          <Link key={k} href={SALES_RETURN_KINDS[k].href} aria-current={k === kind ? 'page' : undefined} className={`${buttonClass} ${k === kind ? 'border-indigo-500 text-indigo-700' : ''}`}>{SALES_RETURN_KINDS[k].title}</Link>
        ))}
        <Link href="/admin/sales-returns/requests" className={buttonClass}>Return requests</Link>
      </nav>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto] lg:items-end">
        <div className="sm:col-span-2 lg:col-span-1">
          <label htmlFor="returns-search" className="mb-1 block text-sm font-medium text-fg-muted">Find a return</label>
          <input id="returns-search" type="search" className={fieldClass} placeholder="Credit note, order or customer" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} />
        </div>
        <div>
          <label htmlFor="returns-from" className="mb-1 block text-sm font-medium text-fg-muted">From</label>
          <input id="returns-from" type="date" className={fieldClass} value={from} max={to === '' ? undefined : to} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label htmlFor="returns-to" className="mb-1 block text-sm font-medium text-fg-muted">To</label>
          <input id="returns-to" type="date" className={fieldClass} value={to} min={from === '' ? undefined : from} onChange={(e) => setTo(e.target.value)} />
        </div>
        <SegmentedChoice label="Show" value={status} options={STATUSES} onChange={setStatus} />
      </div>
      {from === '' && to === '' ? null : <button type="button" className={buttonClass} onClick={() => { setFrom(''); setTo(''); }}>Show all dates</button>}
      {totals === null ? null : (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="What the filter adds up to" data-testid="returns-totals">
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Returns</dt><dd className="text-lg font-bold text-fg-strong">{totals.count.toLocaleString()}</dd></div>
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Value credited</dt><dd className="text-lg font-bold text-fg-strong">{totals.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Damaged</dt><dd className="text-lg font-bold text-fg-strong">{totals.damagedCount.toLocaleString()}</dd></div>
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Still open</dt><dd className="text-lg font-bold text-fg-strong">{totals.open.toLocaleString()}</dd></div>
        </dl>
      )}
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      {list.phase === 'loading' ? <p role="status" className="text-sm text-fg-muted">Loading returns…</p> : null}
      {empty ? <p className="rounded-xl border border-line bg-surface-raised p-8 text-center text-sm text-fg-muted" data-testid="returns-empty">{narrowed ? 'No returns match.' : 'No returns yet.'}</p> : null}
      <ul className="space-y-2" aria-label="Returns" data-testid="sales-returns">
        {list.rows.map((row) => (
          <li key={row.id} className="space-y-2 rounded-xl border border-line bg-surface-raised p-4" data-testid="sales-return">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold break-words text-fg-strong">{row.creditNoteNo}</p>
                <p className="text-sm break-words text-fg-muted">
                  {SALE_WORDS[row.module] ?? row.module} <Link className="text-indigo-600 underline" href={orderHref(row.orderId)}>{row.orderNumber}</Link>
                  {row.customerName === '' ? '' : ` · ${row.customerName}`} · {date(row.at)}
                </p>
                <p className="text-sm break-words text-fg-muted">{REASON_WORDS[row.reasonCode] ?? row.reasonCode}{row.reasonNote === null || row.reasonNote === '' ? '' : `: ${row.reasonNote}`}</p>
              </div>
              <span className="font-mono text-sm font-semibold text-fg-strong">{money(row.currency, row.amount)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={GOODS_TONE[row.goods] ?? 'gray'}>{GOODS_WORDS[row.goods] ?? row.goods}</Chip>
              {row.refund === null ? null : <Chip tone={REFUND_TONE[row.refund] ?? 'gray'}>{REFUND_WORDS[row.refund] ?? row.refund}</Chip>}
              {row.conditions.map((c) => <Chip key={c} tone={c === 'good' ? 'green' : 'red'}>{CONDITION_WORDS[c] ?? c}</Chip>)}
              {row.dispositions.map((d) => <Chip key={d} tone="gray">{DISPOSITION_WORDS[d] ?? d}</Chip>)}
              {row.returnReceiptId === null ? null : <Link className={buttonClass} href={`/admin/finance/receivables/returns/${row.returnReceiptId}`} aria-label={`Open return ${row.returnReceiptNumber ?? ''}`}>Open return</Link>}
            </div>
          </li>
        ))}
      </ul>
      {list.cursor === null ? null : <button type="button" className={buttonClass} disabled={list.phase === 'more'} onClick={list.loadMore}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </>
  );
}
