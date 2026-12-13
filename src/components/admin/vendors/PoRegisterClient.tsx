'use client';

import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import {
  poBulkAction,
  poRegisterAction,
  poRegisterTotalsAction,
} from '@/server/domains/vendors/po-actions';
import type { PoRow, PoTotals } from '@/server/domains/vendors/po-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import {
  Chip,
  LoadFailed,
  PageHeader,
  buttonClass,
  dangerClass,
  fieldClass,
  primaryClass,
} from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import {
  BulkBar,
  ExportLinks,
  FigureTiles,
  FilterPanel,
  QuickViews,
} from '@/components/ui/data-list/ListParts';
import { PO_STATUS } from '@/lib/purchase-order';
import {
  EMPTY_PO_FILTER,
  isUnfiltered,
  narrowedBy,
  poFilterQuery,
  PO_SORTS,
  type PoFilter,
} from '@/lib/po-register';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof poRegisterAction>>, { ok: true }>;

export function PoRegisterClient({
  firstPage,
}: {
  firstPage: ReturnType<typeof poRegisterAction>;
}) {
  const first = use(firstPage);
  return first.ok ? <Register first={first} /> : <LoadFailed error={first.error} />;
}

const money = (n: number): string =>
  n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const day = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** The views people ask for most, each one tap away. */
const VIEWS: { id: string; label: string; set: Partial<PoFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'open', label: 'Still open', set: { openOnly: true } },
  { id: 'approval', label: 'Waiting for approval', set: { status: 'pending_approval' } },
  { id: 'late', label: 'Late', set: { lateOnly: true } },
  { id: 'mine', label: 'Written by me', set: { mine: true } },
];

function Progress({ percent }: { percent: number | null }) {
  if (percent === null) return null;
  return (
    <div className="flex items-center gap-2" title={`${String(percent)}% received`}>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-sunken" aria-hidden>
        <div
          className={`h-full rounded-full ${percent >= 100 ? 'bg-emerald-500' : 'bg-sky-500'}`}
          style={{ width: `${String(percent)}%` }}
        />
      </div>
      <span className="text-xs text-fg-muted tabular-nums">{percent}% in</span>
    </div>
  );
}

interface BulkDone {
  action: 'approve' | 'send' | 'cancel';
  words: string;
  results: { id: string; number: string; ok: boolean; error?: string }[];
}

function Register({ first }: { first: First }) {
  const uid = useId();
  const [filter, setFilter] = useState<PoFilter>(EMPTY_PO_FILTER);
  // What the pickers show for the chosen ids; the filter itself holds only the ids.
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<PoTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  // Orders ticked for a step on several at once, and what the last such step did.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<{
    busy: boolean;
    asking: boolean;
    reason: string;
    done: BulkDone | null;
    error: string | null;
  }>({ busy: false, asking: false, reason: '', done: null, error: null });

  const patch = (p: Partial<PoFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (
    key: 'status' | 'vendorId' | 'categoryId' | 'branchId' | 'currency' | 'sort',
    c: Choice | null,
  ) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<PoRow, PoFilter>({
    load: async (f, cursor) => {
      const res = await poRegisterAction({ ...f, cursor });
      return res.ok
        ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } }
        : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const shownIds = list.rows.map((r) => r.id);
  // A tick on an order that is no longer listed (the filter changed) is dropped, so a step never reaches an order that is not on screen.
  const shown = new Set(shownIds);
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const chosen = list.rows.filter((r) => live.has(r.id));
  const eligible = {
    approve: chosen.filter((r) => r.status === 'pending_approval'),
    send: chosen.filter((r) => r.status === 'approved'),
    cancel: chosen.filter(
      (r) => !['cancelled', 'closed', 'draft', 'received', 'invoiced'].includes(r.status),
    ),
  };
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allTicked = list.rows.length > 0 && list.rows.every((r) => live.has(r.id));
  const run = async (action: 'approve' | 'send' | 'cancel') => {
    const rows = eligible[action];
    if (rows.length === 0) return;
    setBulk((b) => ({ ...b, busy: true, error: null, done: null }));
    const res = await poBulkAction({ action, ids: rows.map((r) => r.id), reason: bulk.reason });
    if (!res.ok) {
      setBulk((b) => ({ ...b, busy: false, error: res.error }));
      return;
    }
    const failed = new Set(res.data.results.filter((x) => !x.ok).map((x) => x.id));
    setTicked(failed);
    setBulk({ busy: false, asking: false, reason: '', done: res.data, error: null });
    list.reload();
    // The figures at the top move with the list.
    setStamp((n) => n + 1);
  };
  const signature = JSON.stringify({ ...filter, sort: 'newest', query: filter.query.trim() });
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      void poRegisterTotalsAction(JSON.parse(signature)).then((r) => {
        if (!live) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);

  const narrowed = narrowedBy(filter);
  const activeView = useMemo(
    () =>
      VIEWS.find(
        (v) =>
          v.id !== 'all' &&
          Object.entries(v.set).every(([k, val]) => filter[k as keyof PoFilter] === val) &&
          narrowedBy(filter) === Object.keys(v.set).length,
      )?.id ?? (narrowed === 0 ? 'all' : ''),
    [filter, narrowed],
  );
  const clear = () => {
    setFilter({ ...EMPTY_PO_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_PO_FILTER, sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const exportQuery = poFilterQuery({ ...filter, query: filter.query.trim() });
  const statusOf = (r: PoRow) => PO_STATUS[r.status] ?? { label: r.status, tone: 'gray' as const };

  const columns: Column<PoRow>[] = [
    {
      id: 'order',
      header: 'Order',
      width: 'w-[14%]',
      card: 'title',
      sort: { asc: 'oldest', desc: 'newest' },
      cell: (r) => r.number ?? 'Draft',
    },
    {
      id: 'vendor',
      header: 'Vendor',
      card: 'subtitle',
      sort: { asc: 'vendor' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.vendorName}</span>
          <span className="block text-xs font-normal text-fg-muted">
            {[r.category, r.branch, r.buyer]
              .filter((x): x is string => x !== null && x !== '')
              .join(' · ')}
          </span>
        </>
      ),
    },
    {
      id: 'dates',
      header: 'Dates',
      width: 'w-[15%]',
      card: 'detail',
      sort: { asc: 'expected' },
      cell: (r) => (
        <>
          <span className="block tabular-nums">{day(r.orderDate)}</span>
          {r.expectedDate === null ? null : (
            <span
              className={`block text-xs tabular-nums ${r.late ? 'font-semibold text-red-700' : 'text-fg-muted'}`}
            >
              Due {day(r.expectedDate)}
              {r.late ? ', late' : ''}
            </span>
          )}
        </>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) => (
        <>
          <Chip tone={statusOf(r).tone}>{statusOf(r).label}</Chip>
          {r.version > 1 ? (
            <span className="mt-1 block text-xs text-fg-muted">Version {r.version}</span>
          ) : null}
        </>
      ),
    },
    {
      id: 'received',
      header: 'Received',
      width: 'w-[11%]',
      card: 'status',
      cell: (r) => <Progress percent={r.receivedPercent} />,
    },
    {
      id: 'total',
      header: 'Total',
      width: 'w-[15%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'smallest', desc: 'largest' },
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className="block font-bold text-fg-strong">{money(r.total)}</span>
          <span className="block text-xs font-normal text-fg-muted">{r.currency}</span>
        </span>
      ),
    },
  ];

  const bulkResult =
    bulk.done === null ? undefined : (
      <div role="status" className="text-sm">
        <p className="font-semibold text-fg-strong">
          {bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length}{' '}
          {bulk.done.results.length === 1 ? 'order' : 'orders'} {bulk.done.words}.
        </p>
        {bulk.done.results.some((x) => !x.ok) ? (
          <ul className="mt-1 space-y-0.5 text-xs text-red-700">
            {bulk.done.results
              .filter((x) => !x.ok)
              .map((x) => (
                <li key={x.id}>
                  {x.number}: {x.error}
                </li>
              ))}
          </ul>
        ) : null}
      </div>
    );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Purchase orders"
        intro="What has been ordered from vendors, what has come in and what is late."
        actions={
          <>
            {first.data.can.export ? (
              <ExportLinks
                base="/api/admin/purchase-orders/export"
                query={exportQuery}
                testId="po-download"
              />
            ) : null}
            {first.data.can.create ? (
              <Link href="/admin/vendors/orders/new" className={primaryClass}>
                New order
              </Link>
            ) : null}
          </>
        }
      />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          {
            key: 'count',
            title: 'Orders',
            body: (
              <span className="text-2xl font-bold tabular-nums">
                {totals === null ? '' : whole(totals.count)}
              </span>
            ),
          },
          {
            key: 'value',
            title: 'Value ordered',
            body: (
              <span className="block space-y-0.5">
                {totals?.byCurrency.map((c) => (
                  <span key={c.currency} className="block text-sm tabular-nums">
                    <span className="text-lg font-bold">{money(c.total)}</span>{' '}
                    <span className="text-fg-muted">{c.currency}</span>
                    {c.open > 0 ? (
                      <span className="block text-xs text-fg-muted">
                        {money(c.open)} still open
                      </span>
                    ) : null}
                  </span>
                ))}
              </span>
            ),
          },
          {
            key: 'late',
            title: 'Late',
            pressLabel: 'Show the late orders',
            onPress: () => applyView('late'),
            ...(totals !== null && totals.late > 0 ? { tone: 'attention' as const } : {}),
            body: (
              <span className="text-2xl font-bold tabular-nums">
                {totals === null ? '' : whole(totals.late)}
              </span>
            ),
          },
          {
            key: 'approval',
            title: 'Waiting for approval',
            pressLabel: 'Show the orders waiting for approval',
            onPress: () => applyView('approval'),
            ...(totals !== null && totals.waitingForApproval > 0 ? { tone: 'warn' as const } : {}),
            body: (
              <span className="text-2xl font-bold tabular-nums">
                {totals === null ? '' : whole(totals.waitingForApproval)}
              </span>
            ),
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
        searchPlaceholder="Order number or vendor"
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            <ChoicePicker
              label="Status"
              source="po-statuses"
              choice={
                picked.status ??
                (filter.status === ''
                  ? null
                  : { id: filter.status, label: PO_STATUS[filter.status]?.label ?? filter.status })
              }
              onChoice={(c) => pick('status', c)}
              placeholder="Any status"
              clearable
            />
            <ChoicePicker
              label="Vendor"
              source="po-register-vendors"
              choice={picked.vendorId ?? null}
              onChoice={(c) => pick('vendorId', c)}
              placeholder="Any vendor"
              clearable
            />
            <ChoicePicker
              label="Sort"
              source="po-sorts"
              choice={picked.sort ?? { id: filter.sort, label: PO_SORTS[filter.sort] }}
              onChoice={(c) => pick('sort', c)}
              clearable={false}
            />
          </>
        }
        more={
          <>
            <ChoicePicker
              label="Category"
              source="po-register-categories"
              choice={picked.categoryId ?? null}
              onChoice={(c) => pick('categoryId', c)}
              placeholder="Any category"
              clearable
            />
            <ChoicePicker
              label="Branch"
              source="po-register-branches"
              choice={picked.branchId ?? null}
              onChoice={(c) => pick('branchId', c)}
              placeholder="Any branch"
              clearable
            />
            <ChoicePicker
              label="Currency"
              source="po-register-currencies"
              choice={picked.currency ?? null}
              onChoice={(c) => pick('currency', c)}
              placeholder="Any currency"
              clearable
            />
            <div className="hidden xl:block" />
            {(
              [
                ['orderFrom', 'Ordered from'],
                ['orderTo', 'Ordered to'],
                ['expectedFrom', 'Expected from'],
                ['expectedTo', 'Expected to'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">
                  {label}
                </label>
                <input
                  id={`${uid}-${k}`}
                  type="date"
                  className={fieldClass}
                  value={filter[k]}
                  onChange={(e) => patch({ [k]: e.target.value })}
                />
              </div>
            ))}
            {(
              [
                ['minTotal', 'Total at least'],
                ['maxTotal', 'Total at most'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">
                  {label}
                </label>
                <input
                  id={`${uid}-${k}`}
                  type="text"
                  inputMode="decimal"
                  className={`${fieldClass} text-right font-mono tabular-nums`}
                  value={filter[k]}
                  onChange={(e) => patch({ [k]: e.target.value.replace(/[^\d.]/g, '') })}
                  autoComplete="off"
                />
              </div>
            ))}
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

      <BulkBar
        count={live.size}
        noun="order"
        error={bulk.error}
        result={bulkResult}
        onClear={() => {
          setTicked(new Set());
          setBulk((b) => ({ ...b, asking: false }));
        }}
      >
        {first.data.can.approve ? (
          <button
            type="button"
            className={primaryClass}
            disabled={bulk.busy || eligible.approve.length === 0}
            onClick={() => void run('approve')}
          >
            Approve{eligible.approve.length === 0 ? '' : ` (${String(eligible.approve.length)})`}
          </button>
        ) : null}
        {first.data.can.release ? (
          <button
            type="button"
            className={buttonClass}
            disabled={bulk.busy || eligible.send.length === 0}
            onClick={() => void run('send')}
          >
            Send to the vendors
            {eligible.send.length === 0 ? '' : ` (${String(eligible.send.length)})`}
          </button>
        ) : null}
        {first.data.can.cancel ? (
          <button
            type="button"
            className={dangerClass}
            disabled={bulk.busy || eligible.cancel.length === 0}
            onClick={() => setBulk((b) => ({ ...b, asking: !b.asking }))}
          >
            Cancel…{eligible.cancel.length === 0 ? '' : ` (${String(eligible.cancel.length)})`}
          </button>
        ) : null}
      </BulkBar>
      {bulk.asking && live.size > 0 ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface-raised p-3"
          aria-label="Cancel the chosen orders"
          onSubmit={(e) => {
            e.preventDefault();
            void run('cancel');
          }}
        >
          <div className="min-w-64 flex-1">
            <label htmlFor={`${uid}-why`} className="mb-1 block text-xs font-semibold text-fg">
              Why are they cancelled
            </label>
            <input
              id={`${uid}-why`}
              className={fieldClass}
              value={bulk.reason}
              maxLength={500}
              autoComplete="off"
              onChange={(e) => setBulk((b) => ({ ...b, reason: e.target.value }))}
            />
          </div>
          <button
            type="submit"
            className={dangerClass}
            disabled={bulk.busy || bulk.reason.trim() === ''}
          >
            {bulk.busy
              ? 'Cancelling…'
              : `Cancel ${String(eligible.cancel.length)} ${eligible.cancel.length === 1 ? 'order' : 'orders'}`}
          </button>
        </form>
      ) : null}

      <DataList
        label="Purchase orders"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/admin/vendors/orders/${r.id}`}
        selection={{
          ids: live,
          onToggle: toggle,
          onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shownIds)),
        }}
        selectLabel={(r) => `Select order ${r.number ?? 'draft'}`}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: PO_SORTS[key as keyof typeof PO_SORTS] })}
        loading={list.phase === 'loading'}
        empty={isUnfiltered(filter) ? 'No purchase orders yet.' : 'No purchase order matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.late ? 'attention' : undefined)}
      />
    </div>
  );
}
