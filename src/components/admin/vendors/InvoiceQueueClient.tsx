'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { invoiceRegisterAction, invoiceRegisterTotalsAction, pickUpInvoicesAction } from '@/server/domains/vendors/invoice-actions';
import type { InvoiceRow, InvoiceTotals } from '@/server/domains/vendors/invoice-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { InvoiceAttachmentsDialog } from './InvoiceAttachmentsDialog';
import { INVOICE_STATE, type InvoiceState } from '@/lib/supplier-invoice';
import { EMPTY_INVOICE_FILTER, INVOICE_SORTS, invoiceFilterQuery, isUnfiltered, narrowedBy, type InvoiceFilter } from '@/lib/supplier-invoice-register';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof invoiceRegisterAction>>, { ok: true }>;

export function InvoiceQueueClient({ firstPage }: { firstPage: ReturnType<typeof invoiceRegisterAction> }) {
  const first = use(firstPage);
  return first.ok ? <Register first={first} /> : <LoadFailed error={first.error} />;
}

const money = (n: number): string => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const day = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The views people ask for most, each one tap away. */
const VIEWS: { id: string; label: string; set: Partial<InvoiceFilter>; needs?: 'create' }[] = [
  { id: 'all', label: 'Being worked on', set: {} },
  { id: 'new', label: 'Not picked up', set: { state: 'submitted' } },
  { id: 'mine', label: 'Picked up by me', set: { mine: true } },
  { id: 'approval', label: 'Waiting for approval', set: { state: 'pending_approval' } },
  { id: 'returned', label: 'Returned to the vendor', set: { state: 'returned' } },
  { id: 'booked', label: 'Booked', set: { state: 'posted' } },
  { id: 'recorded', label: 'Recorded by staff', set: { recorded: true } },
  { id: 'drafts', label: 'My drafts', set: { state: 'draft' }, needs: 'create' },
];

interface BulkDone {
  words: string;
  results: { id: string; number: string; ok: boolean; error?: string }[];
}

function Register({ first }: { first: First }) {
  const uid = useId();
  const [filter, setFilter] = useState<InvoiceFilter>(EMPTY_INVOICE_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<InvoiceTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [filesOf, setFilesOf] = useState<InvoiceRow | null>(null);
  const [bulk, setBulk] = useState<{ busy: boolean; done: BulkDone | null; error: string | null }>({ busy: false, done: null, error: null });

  const patch = (p: Partial<InvoiceFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'state' | 'vendorId' | 'currency' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<InvoiceRow, InvoiceFilter>({
    load: async (f, cursor) => {
      const res = await invoiceRegisterAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const shownIds = list.rows.map((r) => r.id);
  const shown = new Set(shownIds);
  // A tick on an invoice that is no longer listed (the filter changed) is dropped, so a step never reaches an invoice that is not on screen.
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const toPick = list.rows.filter((r) => live.has(r.id) && r.state === 'submitted');
  const toggle = (id: string) => setTicked((t) => {
    const n = new Set(t);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const allTicked = list.rows.length > 0 && list.rows.every((r) => live.has(r.id));
  const pickUp = async () => {
    if (toPick.length === 0) return;
    setBulk({ busy: true, done: null, error: null });
    const res = await pickUpInvoicesAction({ ids: toPick.map((r) => r.id) });
    if (!res.ok) {
      setBulk({ busy: false, done: null, error: res.error });
      return;
    }
    const byId = new Map(list.rows.map((r) => [r.id, r]));
    const named = { ...res.data, results: res.data.results.map((x) => ({ ...x, number: byId.get(x.id)?.number ?? byId.get(x.id)?.vendorInvoiceNo ?? '' })) };
    setTicked(new Set(named.results.filter((x) => !x.ok).map((x) => x.id)));
    setBulk({ busy: false, done: named, error: null });
    list.reload();
    setStamp((n) => n + 1);
  };

  const signature = JSON.stringify({ ...filter, sort: 'newest', query: filter.query.trim() });
  useEffect(() => {
    let live2 = true;
    const wait = setTimeout(() => {
      void invoiceRegisterTotalsAction(JSON.parse(signature)).then((r) => {
        if (!live2) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live2 = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);

  const narrowed = narrowedBy(filter);
  const views = VIEWS.filter((v) => v.needs !== 'create' || first.data.can.create);
  const activeView = useMemo(
    () => views.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof InvoiceFilter] === val) && narrowedBy(filter) === Object.keys(v.set).length)?.id ?? (narrowed === 0 ? 'all' : ''),
    [filter, narrowed, views],
  );
  const reset = (set: Partial<InvoiceFilter>) => {
    setFilter({ ...EMPTY_INVOICE_FILTER, sort: filter.sort, ...set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const exportQuery = invoiceFilterQuery({ ...filter, query: filter.query.trim() });

  const columns: Column<InvoiceRow>[] = [
    { id: 'number', header: 'Invoice', width: 'w-[15%]', card: 'title', sort: { asc: 'oldest', desc: 'newest' }, cell: (r) => (
      <>
        <span className="block font-semibold text-fg-strong">{r.number ?? r.vendorInvoiceNo}</span>
        {r.number === null ? null : <span className="block text-xs font-normal text-fg-muted">Their number {r.vendorInvoiceNo}</span>}
      </>
    ) },
    { id: 'vendor', header: 'Vendor', card: 'subtitle', sort: { asc: 'vendor' }, cell: (r) => (
      <>
        <span className="block font-semibold text-fg-strong">{r.vendorName}</span>
        <span className="block text-xs font-normal text-fg-muted">Order {r.orderNumber}</span>
      </>
    ) },
    { id: 'cu', header: 'CU invoice number', width: 'w-[13%]', card: 'detail', cell: (r) => r.cuInvoiceNo ?? '' },
    { id: 'dates', header: 'Dates', width: 'w-[14%]', card: 'detail', sort: { asc: 'due' }, cell: (r) => (
      <>
        <span className="block tabular-nums">{day(r.invoiceDate)}</span>
        {r.dueDate === null ? null : <span className={`block text-xs tabular-nums ${r.pastDue ? 'font-semibold text-red-700' : 'text-fg-muted'}`}>Due {day(r.dueDate)}{r.pastDue ? ', past due' : ''}</span>}
      </>
    ) },
    { id: 'stage', header: 'Stage', width: 'w-[16%]', card: 'status', cell: (r) => {
      const s = INVOICE_STATE[r.state as InvoiceState];
      return (
        <>
          <Chip tone={s.tone}>{s.label}</Chip>
          <span className="mt-1 block text-xs text-fg-muted">
            {[r.assignedTo === null ? null : `With ${r.assignedTo}`, r.enteredBy === null ? null : `Recorded by ${r.enteredBy}`, r.revision > 1 ? `Version ${String(r.revision)}` : null].filter((x): x is string => x !== null).join(' · ')}
          </span>
        </>
      );
    } },
    { id: 'amounts', header: 'Amount inclusive of VAT', width: 'w-[20%]', align: 'right', card: 'end', sort: { asc: 'smallest', desc: 'largest' }, cell: (r) => (
      <span className="font-mono tabular-nums">
        <span className="block font-bold text-fg-strong">{money(r.total)} <span className="text-xs font-normal text-fg-muted">{r.currency}</span></span>
        <span className="block text-xs font-normal text-fg-muted">{money(r.subtotal)} excl. · VAT {money(r.tax)}</span>
      </span>
    ) },
    { id: 'files', header: 'Files', width: 'w-[9%]', card: 'detail', cell: (r) => (r.files === 0 ? null : <button type="button" className={`${buttonClass} relative z-10`} onClick={() => setFilesOf(r)} aria-label={`View the files of invoice ${r.number ?? r.vendorInvoiceNo}`}>Files ({r.files})</button>) },
  ];

  const bulkResult = bulk.done === null ? undefined : (
    <LiveRegion as="div" kind="status" className="text-sm">
      <p className="font-semibold text-fg-strong">{bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length} {bulk.done.results.length === 1 ? 'invoice' : 'invoices'} {bulk.done.words}.</p>
      {bulk.done.results.some((x) => !x.ok) ? <ul className="mt-1 space-y-0.5 text-xs text-red-700">{bulk.done.results.filter((x) => !x.ok).map((x) => <li key={x.id}>{x.number}: {x.error}</li>)}</ul> : null}
    </LiveRegion>
  );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Supplier invoices"
        intro="Invoices vendors sent, and the ones staff recorded for them. Open one to pick it up, link the goods it is for, check it and move it on."
        actions={
          <>
            {first.data.can.export ? <ExportLinks base="/api/admin/supplier-invoices/export" query={exportQuery} testId="invoice-download" /> : null}
            {first.data.can.create ? <Link href="/admin/vendors/invoices/new" className={primaryClass}>Record an invoice</Link> : null}
          </>
        }
      />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Invoices', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          { key: 'value', title: 'Amount inclusive of VAT', body: (
            <span className="block space-y-0.5">
              {totals?.byCurrency.map((c) => <span key={c.currency} className="block text-sm tabular-nums"><span className="text-lg font-bold">{money(c.total)}</span> <span className="text-fg-muted">{c.currency}</span></span>)}
            </span>
          ) },
          { key: 'new', title: 'Not picked up', pressLabel: 'Show the invoices nobody has picked up', onPress: () => reset({ state: 'submitted' }), ...(totals !== null && totals.notPickedUp > 0 ? { tone: 'warn' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.notPickedUp)}</span> },
          { key: 'approval', title: 'Waiting for approval', pressLabel: 'Show the invoices waiting for approval', onPress: () => reset({ state: 'pending_approval' }), ...(totals !== null && totals.waitingForApproval > 0 ? { tone: 'warn' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.waitingForApproval)}</span> },
          { key: 'past', title: 'Past due', ...(totals !== null && totals.pastDue > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.pastDue)}</span> },
        ]}
      />
      {totalsFailed ? <Tell kind="error" title="The figures above could not be worked out. The list below is not affected." /> : null}

      <QuickViews views={views} active={activeView} onPick={(id) => { const v = views.find((x) => x.id === id); if (v !== undefined) reset(v.set); }} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder="Invoice number, CU invoice number, vendor or order"
        inUse={narrowed}
        onClear={() => reset({})}
        main={
          <>
            <ChoicePicker label="Stage" source="invoice-states" choice={picked.state ?? (filter.state === '' ? null : { id: filter.state, label: INVOICE_STATE[filter.state as InvoiceState].label })} onChoice={(c) => pick('state', c)} placeholder="Being worked on" clearable />
            <ChoicePicker label="Vendor" source="invoice-register-vendors" choice={picked.vendorId ?? null} onChoice={(c) => pick('vendorId', c)} placeholder="Any vendor" clearable />
            <ChoicePicker label="Sort" source="invoice-sorts" choice={picked.sort ?? { id: filter.sort, label: INVOICE_SORTS[filter.sort] }} onChoice={(c) => pick('sort', c)} clearable={false} />
          </>
        }
        more={
          <>
            <ChoicePicker label="Currency" source="invoice-register-currencies" choice={picked.currency ?? null} onChoice={(c) => pick('currency', c)} placeholder="Any currency" clearable />
            {([['dateFrom', 'Invoice dated from'], ['dateTo', 'Invoice dated to']] as const).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
                <input id={`${uid}-${k}`} type="date" className={fieldClass} value={filter[k]} onChange={(e) => patch({ [k]: e.target.value })} />
              </div>
            ))}
            {([['minTotal', 'Total at least'], ['maxTotal', 'Total at most']] as const).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
                <input id={`${uid}-${k}`} type="text" inputMode="decimal" className={`${fieldClass} text-right font-mono tabular-nums`} value={filter[k]} onChange={(e) => patch({ [k]: e.target.value.replace(/[^\d.]/g, '') })} autoComplete="off" />
              </div>
            ))}
          </>
        }
      />

      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}

      {first.data.can.process ? (
        <BulkBar count={live.size} noun="invoice" error={bulk.error} result={bulkResult} onClear={() => setTicked(new Set())}>
          <button type="button" className={primaryClass} disabled={bulk.busy || toPick.length === 0} onClick={() => void pickUp()}>Pick up{toPick.length === 0 ? '' : ` (${String(toPick.length)})`}</button>
        </BulkBar>
      ) : null}

      <DataList
        label="Supplier invoices"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => (r.state === 'draft' ? `/admin/vendors/invoices/drafts/${r.id}` : `/admin/vendors/invoices/${r.id}`)}
        {...(first.data.can.process ? { selection: { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shownIds)) }, selectLabel: (r: InvoiceRow) => `Select invoice ${r.number ?? r.vendorInvoiceNo}` } : {})}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: INVOICE_SORTS[key as keyof typeof INVOICE_SORTS] })}
        loading={list.phase === 'loading'}
        empty={isUnfiltered(filter) ? 'No invoices are waiting for us.' : 'No invoice matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.pastDue ? 'attention' : undefined)}
      />
      {filesOf === null ? null : <InvoiceAttachmentsDialog invoiceId={filesOf.id} title={`Files of invoice ${filesOf.number ?? filesOf.vendorInvoiceNo}`} onClose={() => setFilesOf(null)} />}
    </div>
  );
}
