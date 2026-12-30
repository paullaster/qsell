'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { pettyVoucherBulkAction, pettyVoucherRegisterAction, pettyVoucherTotalsAction } from '@/server/domains/petty-cash/actions';
import type { VoucherRow, VoucherTotals } from '@/server/domains/petty-cash/voucher-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { PETTY_STATUS } from '@/lib/petty-cash';
import { EMPTY_VOUCHER_FILTER, VOUCHER_KINDS, VOUCHER_SORTS, voucherFilterQuery, vouchersNarrowedBy, vouchersUnfiltered, type VoucherFilter } from '@/lib/petty-voucher-register';
import type { Choice } from '@/lib/payment-options';
import { useDate } from '@/components/business-time';

type First = Extract<Awaited<ReturnType<typeof pettyVoucherRegisterAction>>, { ok: true }>;

export function PettyVouchersClient({ firstPage }: { firstPage: ReturnType<typeof pettyVoucherRegisterAction> }) {
  const first = use(firstPage);
  return first.ok ? <Register first={first} /> : <LoadFailed error={first.error} />;
}

const money = (n: number): string => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

/** The views people work from, each one tap away. */
const VIEWS: { id: string; label: string; set: Partial<VoucherFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'approve', label: 'To approve', set: { status: 'pending_approval' } },
  { id: 'pay', label: 'To pay', set: { status: 'approved' } },
  { id: 'paid', label: 'Paid', set: { status: 'paid' } },
  { id: 'mine', label: 'Written by me', set: { mine: true } },
];

interface BulkState {
  busy: boolean;
  error: string | null;
  done: { results: { id: string; ok: boolean; error?: string }[] } | null;
}

function Register({ first }: { first: First }) {
  const uid = useId();
  const date = useDate();
  const [filter, setFilter] = useState<VoucherFilter>(EMPTY_VOUCHER_FILTER);
  // What the pickers show for the chosen ids; the filter itself holds only the ids.
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<VoucherTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<BulkState>({ busy: false, error: null, done: null });

  const patch = (p: Partial<VoucherFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'status' | 'kind' | 'floatId' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<VoucherRow, VoucherFilter>({
    load: async (f, cursor) => {
      const res = await pettyVoucherRegisterAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const shownIds = list.rows.map((r) => r.id);
  // A tick on a cash-out that is no longer listed (the filter changed) is dropped, so a step never reaches one that is not on screen.
  const shown = new Set(shownIds);
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const waiting = list.rows.filter((r) => live.has(r.id) && r.status === 'pending_approval');
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allTicked = list.rows.length > 0 && list.rows.every((r) => live.has(r.id));
  const approve = async () => {
    if (waiting.length === 0) return;
    setBulk({ busy: true, error: null, done: null });
    const res = await pettyVoucherBulkAction({ ids: waiting.map((r) => r.id) });
    if (!res.ok) {
      setBulk({ busy: false, error: res.error, done: null });
      return;
    }
    setTicked(new Set(res.data.results.filter((x) => !x.ok).map((x) => x.id)));
    setBulk({ busy: false, error: null, done: res.data });
    list.reload();
    setStamp((n) => n + 1);
  };

  const signature = JSON.stringify({ ...filter, sort: 'newest', query: filter.query.trim() });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void pettyVoucherTotalsAction(JSON.parse(signature)).then((r) => {
        if (!current) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [signature, stamp]);

  const narrowed = vouchersNarrowedBy(filter);
  const activeView = useMemo(
    () =>
      VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof VoucherFilter] === val) && vouchersNarrowedBy(filter) === Object.keys(v.set).length)?.id ??
      (narrowed === 0 ? 'all' : ''),
    [filter, narrowed],
  );
  const clear = () => {
    setFilter({ ...EMPTY_VOUCHER_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_VOUCHER_FILTER, sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const columns: Column<VoucherRow>[] = [
    { id: 'number', header: 'Voucher', width: 'w-[13%]', card: 'title', sort: { asc: 'oldest', desc: 'newest' }, cell: (r) => r.number ?? 'Draft' },
    {
      id: 'payee',
      header: 'Paid to',
      width: 'w-[22%]',
      card: 'subtitle',
      sort: { asc: 'payee' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.payeeName}</span>
          <span className="block text-xs font-normal text-fg-muted">{r.description}</span>
        </>
      ),
    },
    {
      id: 'float',
      header: 'Float',
      width: 'w-[16%]',
      card: 'detail',
      cell: (r) => (
        <>
          <span className="block">{r.floatName}</span>
          <span className="block text-xs text-fg-muted">{VOUCHER_KINDS[r.kind]}</span>
        </>
      ),
    },
    {
      id: 'on',
      header: 'Written',
      width: 'w-[13%]',
      card: 'detail',
      cell: (r) => (
        <>
          <span className="block tabular-nums">{date(r.createdAt)}</span>
          <span className="block text-xs text-fg-muted">Receipt {r.receiptRef}</span>
        </>
      ),
    },
    {
      id: 'amount',
      header: 'Amount',
      width: 'w-[14%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'smallest', desc: 'largest' },
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className="block font-bold text-fg-strong">{money(r.amount)}</span>
          <span className="block text-xs font-normal text-fg-muted">{r.currency}</span>
        </span>
      ),
    },
    { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (r) => <Chip tone={PETTY_STATUS[r.status].tone}>{PETTY_STATUS[r.status].label}</Chip> },
  ];

  const bulkResult =
    bulk.done === null ? undefined : (
      <LiveRegion as="div" kind="status" className="text-sm">
        <p className="font-semibold text-fg-strong">
          {bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length} {bulk.done.results.length === 1 ? 'cash-out' : 'cash-outs'} approved.
        </p>
        {bulk.done.results.some((x) => !x.ok) ? (
          <ul className="mt-1 space-y-0.5 text-xs text-red-700">
            {bulk.done.results.filter((x) => !x.ok).map((x) => (
              <li key={x.id}>{list.rows.find((r) => r.id === x.id)?.number ?? 'A cash-out'}: {x.error}</li>
            ))}
          </ul>
        ) : null}
      </LiveRegion>
    );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Cash-outs"
        intro="Every payment made out of a petty cash float."
        actions={
          <>
            {first.data.can.export ? <ExportLinks base="/api/admin/petty-cash/vouchers/export" query={voucherFilterQuery({ ...filter, query: filter.query.trim() })} testId="voucher-download" /> : null}
            {first.data.can.create ? <Link href="/admin/petty-cash/vouchers/new" className={primaryClass}>New cash-out</Link> : null}
          </>
        }
      />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Cash-outs', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          {
            key: 'paid',
            title: 'Paid out',
            body: (
              <span className="block space-y-0.5">
                {(totals?.paidOut ?? []).map((c) => (
                  <span key={c.currency} className="block text-sm tabular-nums">
                    <span className="text-lg font-bold">{money(c.amount)}</span> <span className="text-fg-muted">{c.currency}</span>
                  </span>
                ))}
              </span>
            ),
          },
          {
            key: 'approve',
            title: 'To approve',
            pressLabel: 'Show the cash-outs waiting for approval',
            onPress: () => applyView('approve'),
            ...(totals !== null && totals.toApprove > 0 ? { tone: 'warn' as const } : {}),
            body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.toApprove)}</span>,
          },
          {
            key: 'pay',
            title: 'To pay',
            pressLabel: 'Show the approved cash-outs still to be paid',
            onPress: () => applyView('pay'),
            ...(totals !== null && totals.toPay > 0 ? { tone: 'attention' as const } : {}),
            body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.toPay)}</span>,
          },
        ]}
      />
      {totalsFailed ? <Tell kind="error" title="The figures above could not be worked out. The list below is not affected." /> : null}

      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder="Voucher, who was paid, what for or receipt number"
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            <ChoicePicker
              label="Status"
              source="petty-voucher-statuses"
              choice={picked.status ?? (filter.status === '' ? null : { id: filter.status, label: PETTY_STATUS[filter.status].label })}
              onChoice={(c) => pick('status', c)}
              placeholder="Any status"
              clearable
            />
            <ChoicePicker label="Float" source="petty-register-floats" choice={picked.floatId ?? null} onChoice={(c) => pick('floatId', c)} placeholder="Any float" clearable />
            <ChoicePicker label="Sort" source="petty-voucher-sorts" choice={picked.sort ?? { id: filter.sort, label: VOUCHER_SORTS[filter.sort] }} onChoice={(c) => pick('sort', c)} clearable={false} />
          </>
        }
        more={
          <>
            <ChoicePicker
              label="Kind"
              source="petty-voucher-kinds"
              choice={picked.kind ?? (filter.kind === '' ? null : { id: filter.kind, label: VOUCHER_KINDS[filter.kind] })}
              onChoice={(c) => pick('kind', c)}
              placeholder="Any kind"
              clearable
            />
            {([['writtenFrom', 'Written from'], ['writtenTo', 'Written to']] as const).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
                <input id={`${uid}-${k}`} type="date" className={fieldClass} value={filter[k]} onChange={(e) => patch({ [k]: e.target.value })} />
              </div>
            ))}
            <div className="hidden xl:block" />
            {([['minAmount', 'Amount at least'], ['maxAmount', 'Amount at most']] as const).map(([k, label]) => (
              <div key={k}>
                <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">{label}</label>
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
        <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} />
      ) : null}

      {first.data.can.approve ? (
        <BulkBar
          count={live.size}
          noun="cash-out"
          error={bulk.error}
          result={bulkResult}
          onClear={() => {
            setTicked(new Set());
            setBulk((b) => ({ ...b, done: null, error: null }));
          }}
        >
          <button type="button" className={primaryClass} disabled={bulk.busy || waiting.length === 0} onClick={() => void approve()}>
            Approve{waiting.length === 0 ? '' : ` (${String(waiting.length)})`}
          </button>
        </BulkBar>
      ) : null}

      <DataList
        label="Petty cash vouchers"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/admin/petty-cash/vouchers/${r.id}`}
        {...(first.data.can.approve
          ? {
              selection: { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shownIds)) },
              selectLabel: (r: VoucherRow) => `Select cash-out ${r.number ?? 'draft'}`,
            }
          : {})}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: VOUCHER_SORTS[key as keyof typeof VOUCHER_SORTS] })}
        loading={list.phase === 'loading'}
        empty={vouchersUnfiltered(filter) ? 'No petty cash voucher has been written yet.' : 'No cash-out matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.status === 'pending_approval' || r.status === 'approved' ? 'attention' : undefined)}
      />
    </div>
  );
}
