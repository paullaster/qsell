'use client';

import { useWhen, useDate } from '@/components/business-time';
import Link from 'next/link';
import { use, useEffect, useId, useState } from 'react';
import { stockTransfersPageAction, stockTransferTotalsAction } from '@/server/domains/stock/transfer-actions';
import type { TransferRow, TransferTotals } from '@/server/domains/stock/transfer-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { TRANSFER_STATE_WORDS, isTransferState } from '@/lib/stock-documents';
import { EMPTY_TRANSFER_FILTER, LATE_DAYS, TRANSFER_SORTS, transferFilterQuery, transferNarrowedBy, type TransferFilter } from '@/lib/transfer-register';
import type { Choice } from '@/lib/payment-options';

type FirstPage = Extract<Awaited<ReturnType<typeof stockTransfersPageAction>>, { ok: true }>;

const VIEWS: { id: string; label: string; set: Partial<TransferFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'waiting', label: 'Waiting to be sent', set: { waitingOnly: true } },
  { id: 'way', label: 'On its way', set: { onItsWayOnly: true } },
  { id: 'late', label: `Late (over ${String(LATE_DAYS)} days)`, set: { lateOnly: true } },
  { id: 'received', label: 'Received', set: { state: 'received' } },
  { id: 'mine', label: 'Mine', set: { mine: true } },
];

const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const ageWords = (days: number): string => {
  if (days === 0) return 'sent today';
  return days === 1 ? 'on its way for 1 day' : `on its way for ${String(days)} days`;
};

export function TransfersClient({ firstPage, canRequest }: { firstPage: ReturnType<typeof stockTransfersPageAction>; canRequest: Promise<boolean> }) {
  const first = use(firstPage);
  const may = use(canRequest);
  return first.ok ? <TransfersView first={first} may={may} /> : <LoadFailed error={first.error} />;
}

function DateField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-fg">
        {label}
      </label>
      <input id={id} type="date" className={fieldClass} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function TransfersView({ first, may }: { first: FirstPage; may: boolean }) {
  const when = useWhen();
  const date = useDate();
  const uid = useId();
  const [filter, setFilter] = useState<TransferFilter>(EMPTY_TRANSFER_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<TransferTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const patch = (p: Partial<TransferFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'state' | 'fromId' | 'toId' | 'productId' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<TransferRow, TransferFilter>({
    load: async (f, cursor) => {
      const res = await stockTransfersPageAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const signature = JSON.stringify({ ...filter, sort: 'newest', query: filter.query.trim() });
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      void stockTransferTotalsAction(JSON.parse(signature)).then((r) => {
        if (!live) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [signature]);

  const narrowed = transferNarrowedBy(filter);
  const activeView =
    VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof TransferFilter] === val) && narrowed === Object.keys(v.set).length)?.id ?? (narrowed === 0 ? 'all' : '');
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_TRANSFER_FILTER, sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const clear = () => {
    setFilter({ ...EMPTY_TRANSFER_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const columns: Column<TransferRow>[] = [
    { id: 'number', header: 'Transfer', width: 'w-[13%]', card: 'title', sort: { asc: 'oldest', desc: 'newest' }, cell: (r) => <span className="font-mono font-semibold">{r.number}</span> },
    {
      id: 'route',
      header: 'From and to',
      card: 'subtitle',
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">
            {r.fromCode} → {r.toCode}
          </span>
          <span className="block text-xs font-normal text-fg-muted">
            {r.fromName} to {r.toName}
          </span>
        </>
      ),
    },
    { id: 'products', header: 'Products', width: 'w-[8%]', align: 'right', sort: { asc: 'products', desc: 'products' }, cell: (r) => <span className="tabular-nums">{r.lines}</span> },
    {
      id: 'status',
      header: 'Status',
      width: 'w-[17%]',
      card: 'status',
      cell: (r) => {
        const words = isTransferState(r.state) ? TRANSFER_STATE_WORDS[r.state] : { label: r.state, tone: 'gray' as const };
        return (
          <>
            <Chip tone={words.tone}>{words.label}</Chip>
            {r.daysOnItsWay === null ? null : <span className={`mt-1 block text-xs ${r.late ? 'font-semibold text-red-700' : 'text-fg-muted'}`}>{ageWords(r.daysOnItsWay)}</span>}
          </>
        );
      },
    },
    {
      id: 'raised',
      header: 'Raised',
      width: 'w-[16%]',
      sort: { asc: 'oldest', desc: 'newest' },
      cell: (r) => (
        <>
          <span className="block tabular-nums">{when(r.createdAt)}</span>
          <span className="block text-xs text-fg-muted">by {r.createdByName}</span>
        </>
      ),
    },
    { id: 'sent', header: 'Sent', width: 'w-[11%]', sort: { asc: 'longest', desc: 'sent' }, cell: (r) => (r.shippedAt === null ? null : date(r.shippedAt)) },
    { id: 'received', header: 'Received', width: 'w-[11%]', cell: (r) => (r.lastReceivedAt === null ? null : date(r.lastReceivedAt)) },
  ];

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Stock transfers"
        intro="Moving stock from one location to another. The stock leaves the sender when the transfer is sent, is on its way until it is received, and what does not arrive is written off or sent back."
        actions={
          <>
            {first.data.exportFiles ? <ExportLinks base="/api/admin/inventory/transfers/export" query={transferFilterQuery({ ...filter, query: filter.query.trim() })} testId="transfer-download" /> : null}
            {may && first.data.ledgerOn ? (
              <Link href="/admin/inventory/transfers/new" className={primaryClass}>
                New transfer
              </Link>
            ) : null}
          </>
        }
      />
      {first.data.ledgerOn ? null : (
        <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">
          Transfers work on the new stock ledger, which is not switched on for this company yet. Existing transfers can still be read.
        </p>
      )}

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Transfers', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          {
            key: 'waiting',
            title: 'Waiting to be sent',
            pressLabel: 'Show the transfers waiting to be sent',
            onPress: () => applyView('waiting'),
            ...(totals !== null && totals.waiting > 0 ? { tone: 'warn' as const } : {}),
            body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.waiting)}</span>,
          },
          { key: 'way', title: 'On its way', pressLabel: 'Show the transfers on their way', onPress: () => applyView('way'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.onItsWay)}</span> },
          {
            key: 'late',
            title: `Late, over ${String(LATE_DAYS)} days`,
            pressLabel: 'Show the late transfers',
            onPress: () => applyView('late'),
            ...(totals !== null && totals.late > 0 ? { tone: 'attention' as const } : {}),
            body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.late)}</span>,
          },
        ]}
      />
      {totalsFailed ? (
        <p role="alert" className="text-sm text-red-700">
          The figures above could not be worked out. The list below is not affected.
        </p>
      ) : null}

      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder="Transfer number, note or place"
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            <ChoicePicker label="Status" source="stock-transfer-states" choice={picked.state ?? (filter.state === '' ? null : { id: filter.state, label: isTransferState(filter.state) ? TRANSFER_STATE_WORDS[filter.state].label : filter.state })} onChoice={(c) => pick('state', c)} placeholder="Any status" clearable />
            <ChoicePicker label="From place" source="stock-locations" choice={picked.fromId ?? null} onChoice={(c) => pick('fromId', c)} placeholder="Any place" clearable />
            <ChoicePicker label="To place" source="stock-locations" choice={picked.toId ?? null} onChoice={(c) => pick('toId', c)} placeholder="Any place" clearable />
          </>
        }
        more={
          <>
            <ChoicePicker label="Carrying this product" source="stock-products" choice={picked.productId ?? null} onChoice={(c) => pick('productId', c)} placeholder="Any product" clearable />
            <ChoicePicker label="Order" source="stock-transfer-sorts" choice={picked.sort ?? { id: filter.sort, label: TRANSFER_SORTS[filter.sort] }} onChoice={(c) => pick('sort', c)} clearable={false} />
            <div className="hidden xl:block" />
            <div className="hidden xl:block" />
            <DateField id={`${uid}-rf`} label="Raised from" value={filter.raisedFrom} onChange={(v) => patch({ raisedFrom: v })} />
            <DateField id={`${uid}-rt`} label="Raised to" value={filter.raisedTo} onChange={(v) => patch({ raisedTo: v })} />
            <DateField id={`${uid}-sf`} label="Sent from" value={filter.sentFrom} onChange={(v) => patch({ sentFrom: v })} />
            <DateField id={`${uid}-st`} label="Sent to" value={filter.sentTo} onChange={(v) => patch({ sentTo: v })} />
            <DateField id={`${uid}-vf`} label="Received from" value={filter.receivedFrom} onChange={(v) => patch({ receivedFrom: v })} />
            <DateField id={`${uid}-vt`} label="Received to" value={filter.receivedTo} onChange={(v) => patch({ receivedTo: v })} />
          </>
        }
      />

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}

      <DataList
        label="Stock transfers"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/admin/inventory/transfers/${r.id}`}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: TRANSFER_SORTS[key as keyof typeof TRANSFER_SORTS] })}
        loading={list.phase === 'loading'}
        empty={narrowed === 0 && filter.query === '' ? 'No transfers yet.' : 'No transfer matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.late ? 'attention' : undefined)}
      />
    </div>
  );
}
