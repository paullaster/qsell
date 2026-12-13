'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import {
  requisitionRegisterAction,
  requisitionRegisterTotalsAction,
} from '@/server/domains/vendors/requisition-actions';
import type { ReqRow, ReqTotals } from '@/server/domains/vendors/requisition-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import {
  Chip,
  LoadFailed,
  PageHeader,
  buttonClass,
  fieldClass,
  primaryClass,
} from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import {
  ExportLinks,
  FigureTiles,
  FilterPanel,
  QuickViews,
} from '@/components/ui/data-list/ListParts';
import { requisitionStatus } from '@/lib/purchase-requisition';
import {
  EMPTY_REQ_FILTER,
  REQ_SORTS,
  reqFilterQuery,
  reqNarrowedBy,
  type ReqFilter,
} from '@/lib/requisition-register';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof requisitionRegisterAction>>, { ok: true }>;

export function RequisitionRegisterClient({
  firstPage,
}: {
  firstPage: ReturnType<typeof requisitionRegisterAction>;
}) {
  const first = use(firstPage);
  return first.ok ? <Register first={first} /> : <LoadFailed error={first.error} />;
}

const money = (n: number): string =>
  n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
const day = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

const VIEWS: { id: string; label: string; set: Partial<ReqFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'open', label: 'Still open', set: { openOnly: true } },
  { id: 'waiting', label: 'Waiting for approval', set: { status: 'submitted' } },
  { id: 'approved', label: 'Approved, not yet ordered', set: { status: 'approved' } },
  { id: 'overdue', label: 'Overdue', set: { overdueOnly: true } },
  { id: 'mine', label: 'Mine', set: { mine: true } },
];

function Register({ first }: { first: First }) {
  const [filter, setFilter] = useState<ReqFilter>(EMPTY_REQ_FILTER);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<ReqTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const patch = (p: Partial<ReqFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'status' | 'categoryId' | 'branchId' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<ReqRow, ReqFilter>({
    load: async (f, cursor) => {
      const res = await requisitionRegisterAction({ ...f, cursor });
      return res.ok
        ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } }
        : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const signature = JSON.stringify({ ...filter, sort: 'newest', query: filter.query.trim() });
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      void requisitionRegisterTotalsAction(JSON.parse(signature)).then((r) => {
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

  const narrowed = reqNarrowedBy(filter);
  const activeView =
    VIEWS.find(
      (v) =>
        v.id !== 'all' &&
        Object.entries(v.set).every(([k, val]) => filter[k as keyof ReqFilter] === val) &&
        narrowed === Object.keys(v.set).length,
    )?.id ?? (narrowed === 0 ? 'all' : '');
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_REQ_FILTER, sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const clear = () => {
    setFilter({ ...EMPTY_REQ_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const statusOf = (r: ReqRow) => requisitionStatus(r.status);

  const columns: Column<ReqRow>[] = [
    {
      id: 'number',
      header: 'Requisition',
      width: 'w-[14%]',
      card: 'title',
      sort: { asc: 'oldest', desc: 'newest' },
      cell: (r) => r.number ?? 'Draft',
    },
    {
      id: 'title',
      header: 'For',
      card: 'subtitle',
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.title}</span>
          <span className="block text-xs font-normal text-fg-muted">
            {[r.category, r.branch, r.requester === null ? null : `asked by ${r.requester}`]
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
      sort: { asc: 'needed' },
      cell: (r) => (
        <>
          <span className="block tabular-nums">Written {day(r.createdAt)}</span>
          {r.neededBy === null ? null : (
            <span
              className={`block text-xs tabular-nums ${r.overdue ? 'font-semibold text-red-700' : 'text-fg-muted'}`}
            >
              Needed {day(r.neededBy)}
              {r.overdue ? ', overdue' : ''}
            </span>
          )}
        </>
      ),
    },
    {
      id: 'items',
      header: 'Items',
      width: 'w-[8%]',
      align: 'right',
      cell: (r) => <span className="tabular-nums">{r.items}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) => <Chip tone={statusOf(r).tone}>{statusOf(r).label}</Chip>,
    },
    {
      id: 'total',
      header: 'Estimated total',
      width: 'w-[15%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'smallest', desc: 'largest' },
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className="block font-bold text-fg-strong">{money(r.estimatedTotal)}</span>
          <span className="block text-xs font-normal text-fg-muted">{r.currency}</span>
        </span>
      ),
    },
  ];

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Purchase requisitions"
        intro="Requests to buy something. Another person approves; an approved one becomes a request for quotation or an order."
        actions={
          <>
            {first.data.exportFiles ? (
              <ExportLinks
                base="/api/admin/requisitions/export"
                query={reqFilterQuery({ ...filter, query: filter.query.trim() })}
                testId="req-download"
              />
            ) : null}
            {first.data.can.create ? (
              <Link href="/admin/vendors/requisitions/new" className={primaryClass}>
                New requisition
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
            title: 'Requisitions',
            body: (
              <span className="text-2xl font-bold tabular-nums">
                {totals === null ? '' : whole(totals.count)}
              </span>
            ),
          },
          {
            key: 'value',
            title: 'Estimated value',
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
            key: 'waiting',
            title: 'Waiting for approval',
            pressLabel: 'Show the requisitions waiting for approval',
            onPress: () => applyView('waiting'),
            ...(totals !== null && totals.waiting > 0 ? { tone: 'warn' as const } : {}),
            body: (
              <span className="text-2xl font-bold tabular-nums">
                {totals === null ? '' : whole(totals.waiting)}
              </span>
            ),
          },
          {
            key: 'overdue',
            title: 'Overdue',
            pressLabel: 'Show the overdue requisitions',
            onPress: () => applyView('overdue'),
            ...(totals !== null && totals.overdue > 0 ? { tone: 'attention' as const } : {}),
            body: (
              <span className="text-2xl font-bold tabular-nums">
                {totals === null ? '' : whole(totals.overdue)}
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
        searchPlaceholder="Number, title or who asked"
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            <ChoicePicker
              label="Status"
              source="requisition-statuses"
              choice={
                picked.status ??
                (filter.status === ''
                  ? null
                  : { id: filter.status, label: requisitionStatus(filter.status).label })
              }
              onChoice={(c) => pick('status', c)}
              placeholder="Any status"
              clearable
            />
            <ChoicePicker
              label="Kind of purchase"
              source="requisition-register-categories"
              choice={picked.categoryId ?? null}
              onChoice={(c) => pick('categoryId', c)}
              placeholder="Any kind"
              clearable
            />
            <ChoicePicker
              label="Sort"
              source="requisition-sorts"
              choice={picked.sort ?? { id: filter.sort, label: REQ_SORTS[filter.sort] }}
              onChoice={(c) => pick('sort', c)}
              clearable={false}
            />
          </>
        }
        more={
          <>
            <ChoicePicker
              label="Branch"
              source="requisition-register-branches"
              choice={picked.branchId ?? null}
              onChoice={(c) => pick('branchId', c)}
              placeholder="Any branch"
              clearable
            />
            {(
              [
                ['neededFrom', 'Needed from'],
                ['neededTo', 'Needed to'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`req-${k}`} className="mb-1 block text-xs font-semibold text-fg">
                  {label}
                </label>
                <input
                  id={`req-${k}`}
                  type="date"
                  className={fieldClass}
                  value={filter[k]}
                  onChange={(e) => patch({ [k]: e.target.value })}
                />
              </div>
            ))}
            <div className="hidden xl:block" />
            {(
              [
                ['minTotal', 'Estimated total at least'],
                ['maxTotal', 'Estimated total at most'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`req-${k}`} className="mb-1 block text-xs font-semibold text-fg">
                  {label}
                </label>
                <input
                  id={`req-${k}`}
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

      <DataList
        label="Purchase requisitions"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/admin/vendors/requisitions/${r.id}`}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: REQ_SORTS[key as keyof typeof REQ_SORTS] })}
        loading={list.phase === 'loading'}
        empty={
          narrowed === 0 && filter.query === ''
            ? 'There are no requisitions yet.'
            : 'No requisition matches that.'
        }
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.overdue ? 'attention' : undefined)}
      />
    </div>
  );
}
