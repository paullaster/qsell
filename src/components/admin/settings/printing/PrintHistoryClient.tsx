'use client';

import Link from 'next/link';
import { Suspense, use, useEffect, useState } from 'react';
import { printHistoryPageAction, printHistoryTotalsAction } from '@/server/domains/printing/actions';
import type { PrintHistoryRow, PrintHistoryTotals } from '@/server/domains/printing/print-history';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Chip, LoadFailed, PageHeader, PageSkeleton, buttonClass, fieldClass } from '@/components/ui/screen-kit';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { usePagedList } from '@/components/ui/usePagedList';
import { useWhen } from '@/components/business-time';
import { PRINT_DOCUMENT_LABELS, isPrintDocument } from '@/lib/print-profiles';

type FirstPage = Awaited<ReturnType<typeof printHistoryPageAction>>;
const CHANNEL_WORDS: Record<string, string> = { print: 'Printed', download: 'Downloaded', email: 'Emailed' };

export function PrintHistoryClient({ firstPromise }: { firstPromise: Promise<FirstPage> }) {
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <Suspense fallback={<PageSkeleton label="Loading the printouts" />}>
        <Loaded firstPromise={firstPromise} />
      </Suspense>
    </div>
  );
}

function Loaded({ firstPromise }: { firstPromise: Promise<FirstPage> }) {
  const first = use(firstPromise);
  return first.ok ? <Body first={first.data} /> : <LoadFailed error={first.error} />;
}

function Body({ first }: { first: { rows: PrintHistoryRow[]; nextCursor: string | null } }) {
  const when = useWhen();
  const [typed, setTyped] = useState('');
  const query = useDebouncedValue(typed, 300);
  const [kind, setKind] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [totals, setTotals] = useState<PrintHistoryTotals | null>(null);
  const filters = { kind: kind ?? '', query, from, to };
  const list = usePagedList<PrintHistoryRow, typeof filters>({
    filters,
    initialPage: { ok: true, data: first },
    load: async (f, cursor) => {
      const r = await printHistoryPageAction({ ...f, cursor });
      return r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error };
    },
  });
  useEffect(() => {
    let live = true;
    void printHistoryTotalsAction(filters).then((r) => {
      if (live) setTotals(r.ok ? r.data : null);
    });
    return () => {
      live = false;
    };
    // `filters` is rebuilt each render; its parts are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, query, from, to]);
  const empty = list.phase !== 'loading' && list.phase !== 'error' && list.rows.length === 0;
  const narrowed = kind !== null || query !== '' || from !== '' || to !== '';
  return (
    <>
      <PageHeader
        title="Who printed what"
        intro="Every printout, download and email of a document, with who made it. The first is the original; each later one is a copy."
        actions={<Link href="/admin/settings/printing" className={buttonClass}>Printing settings</Link>}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto] lg:items-end">
        <ChoicePicker label="Document" source="print-documents" choice={kind !== null && isPrintDocument(kind) ? { id: kind, label: PRINT_DOCUMENT_LABELS[kind] } : null} onChoice={(c) => setKind(c === null ? null : c.id)} clearable />
        <div>
          <label htmlFor="prints-search" className="mb-1 block text-sm font-medium text-fg-muted">Find a printout</label>
          <input id="prints-search" type="search" className={fieldClass} placeholder="Document number or person" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} />
        </div>
        <div>
          <label htmlFor="prints-from" className="mb-1 block text-sm font-medium text-fg-muted">From</label>
          <input id="prints-from" type="date" className={fieldClass} value={from} max={to === '' ? undefined : to} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label htmlFor="prints-to" className="mb-1 block text-sm font-medium text-fg-muted">To</label>
          <input id="prints-to" type="date" className={fieldClass} value={to} min={from === '' ? undefined : from} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {from === '' && to === '' ? null : <button type="button" className={buttonClass} onClick={() => { setFrom(''); setTo(''); }}>Show all dates</button>}
      {totals === null ? null : (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="What the filter adds up to" data-testid="prints-totals">
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Printouts</dt><dd className="text-lg font-bold text-fg-strong">{totals.printouts.toLocaleString()}</dd></div>
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Originals</dt><dd className="text-lg font-bold text-fg-strong">{totals.originals.toLocaleString()}</dd></div>
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Copies</dt><dd className="text-lg font-bold text-fg-strong">{totals.copies.toLocaleString()}</dd></div>
          <div className="rounded-xl border border-line bg-surface-raised p-3"><dt className="text-xs text-fg-muted">Documents printed again</dt><dd className="text-lg font-bold text-fg-strong">{totals.reprinted.toLocaleString()}</dd></div>
        </dl>
      )}
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      {list.phase === 'loading' ? <p role="status" className="text-sm text-fg-muted">Loading printouts…</p> : null}
      {empty ? <p className="rounded-xl border border-line bg-surface-raised p-8 text-center text-sm text-fg-muted" data-testid="prints-empty">{narrowed ? 'No printouts match.' : 'Nothing has been printed yet.'}</p> : null}
      <ul className="space-y-2" aria-label="Printouts" data-testid="print-history">
        {list.rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface-raised p-4" data-testid="printout">
            <div className="min-w-0">
              <p className="font-semibold break-words text-fg-strong">{PRINT_DOCUMENT_LABELS[isPrintDocument(row.kind) ? row.kind : 'invoice']} {row.documentNumber}</p>
              <p className="text-sm break-words text-fg-muted">{CHANNEL_WORDS[row.channel] ?? row.channel} by {row.printedBy} · {when(row.printedAt)}</p>
              <p className="text-sm break-words text-fg-muted">{row.paper}{row.printerName === '' ? '' : ` · ${row.printerName}`}</p>
            </div>
            <Chip tone={row.copyNo === 1 ? 'green' : 'amber'}>{row.copyNo === 1 ? 'Original' : `Copy ${String(row.copyNo)}`}</Chip>
          </li>
        ))}
      </ul>
      {list.cursor === null ? null : <button type="button" className={buttonClass} disabled={list.phase === 'more'} onClick={list.loadMore}>{list.phase === 'more' ? 'Loading…' : 'Show more'}</button>}
    </>
  );
}
