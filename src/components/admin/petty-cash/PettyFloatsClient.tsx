'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { pettyFloatBulkAction, pettyFloatRegisterAction, pettyFloatTotalsAction } from '@/server/domains/petty-cash/actions';
import type { FloatRow, FloatTotals } from '@/server/domains/petty-cash/float-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { EMPTY_FLOAT_FILTER, FLOAT_SORTS, FLOAT_STATES, floatFilterQuery, floatsNarrowedBy, floatsUnfiltered, type FloatFilter } from '@/lib/petty-float-register';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof pettyFloatRegisterAction>>, { ok: true }>;

export function PettyFloatsClient({ firstPage }: { firstPage: ReturnType<typeof pettyFloatRegisterAction> }) {
  const first = use(firstPage);
  return first.ok ? <Register first={first} /> : <LoadFailed error={first.error} />;
}

const money = (n: number): string => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

/** The views people ask for most, each one tap away. */
const VIEWS: { id: string; label: string; set: Partial<FloatFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'use', label: 'In use', set: { state: 'on' } },
  { id: 'low', label: 'Below the minimum', set: { lowOnly: true } },
  { id: 'topup', label: 'Waiting for a top-up', set: { needsTopUp: true } },
  { id: 'mine', label: 'Looked after by me', set: { mine: true } },
  { id: 'off', label: 'Switched off', set: { state: 'off' } },
];

interface BulkState {
  busy: boolean;
  error: string | null;
  done: { action: 'on' | 'off'; results: { id: string; ok: boolean; error?: string }[] } | null;
}

function Register({ first }: { first: First }) {
  const uid = useId();
  const [filter, setFilter] = useState<FloatFilter>(EMPTY_FLOAT_FILTER);
  // What the pickers show for the chosen ids; the filter itself holds only the ids.
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<FloatTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<BulkState>({ busy: false, error: null, done: null });

  const patch = (p: Partial<FloatFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'state' | 'custodianId' | 'currency' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };

  const list = usePagedList<FloatRow, FloatFilter>({
    load: async (f, cursor) => {
      const res = await pettyFloatRegisterAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query: filter.query.trim() },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  const shownIds = list.rows.map((r) => r.id);
  // A tick on a float that is no longer listed (the filter changed) is dropped, so a step never reaches a float that is not on screen.
  const shown = new Set(shownIds);
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const chosen = list.rows.filter((r) => live.has(r.id));
  const eligible = { on: chosen.filter((r) => !r.active), off: chosen.filter((r) => r.active) };
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allTicked = list.rows.length > 0 && list.rows.every((r) => live.has(r.id));
  const run = async (action: 'on' | 'off') => {
    const rows = eligible[action];
    if (rows.length === 0) return;
    setBulk({ busy: true, error: null, done: null });
    const res = await pettyFloatBulkAction({ action, ids: rows.map((r) => r.id) });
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
      void pettyFloatTotalsAction(JSON.parse(signature)).then((r) => {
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

  const narrowed = floatsNarrowedBy(filter);
  const activeView = useMemo(
    () =>
      VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof FloatFilter] === val) && floatsNarrowedBy(filter) === Object.keys(v.set).length)?.id ??
      (narrowed === 0 ? 'all' : ''),
    [filter, narrowed],
  );
  const clear = () => {
    setFilter({ ...EMPTY_FLOAT_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY_FLOAT_FILTER, sort: filter.sort, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const columns: Column<FloatRow>[] = [
    {
      id: 'float',
      header: 'Float',
      width: 'w-[19%]',
      card: 'title',
      sort: { asc: 'name', desc: 'newest' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.name}</span>
          <span className="block text-xs font-normal text-fg-muted">{r.code}</span>
        </>
      ),
    },
    { id: 'who', header: 'Looked after by', width: 'w-[13%]', card: 'subtitle', cell: (r) => r.custodianName ?? '' },
    {
      id: 'cash',
      header: 'Cash in the float',
      width: 'w-[16%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'lowest', desc: 'highest' },
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className="block font-bold text-fg-strong">{money(r.balance)}</span>
          <span className="block text-xs font-normal text-fg-muted">{r.currency}</span>
        </span>
      ),
    },
    {
      id: 'level',
      header: 'Topped up to',
      width: 'w-[14%]',
      align: 'right',
      card: 'detail',
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className="block">{money(r.floatAmount)}</span>
          <span className="block text-xs text-fg-muted">Minimum {money(r.minimumBalance)}</span>
        </span>
      ),
    },
    {
      id: 'limits',
      header: 'Limits',
      width: 'w-[22%]',
      align: 'right',
      card: 'detail',
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className="block whitespace-nowrap">{money(r.perVoucherLimit)} a voucher</span>
          <span className="block whitespace-nowrap text-xs text-fg-muted">{money(r.dailyLimit)} a day</span>
          <span className="block whitespace-nowrap text-xs text-fg-muted">{money(r.spentToday)} paid today</span>
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <Chip tone={r.active ? 'green' : 'gray'}>{r.active ? FLOAT_STATES.on : FLOAT_STATES.off}</Chip>
          {r.active && r.low ? <Chip tone="red">Below its minimum</Chip> : null}
          {r.active && r.waitingForTopUp > 0 ? <Chip tone="amber">{whole(r.waitingForTopUp)} to top up</Chip> : null}
        </span>
      ),
    },
  ];

  const bulkResult =
    bulk.done === null ? undefined : (
      <LiveRegion as="div" kind="status" className="text-sm">
        <p className="font-semibold text-fg-strong">
          {bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length} {bulk.done.results.length === 1 ? 'float' : 'floats'}{' '}
          {bulk.done.action === 'on' ? 'switched on' : 'switched off'}.
        </p>
        {bulk.done.results.some((x) => !x.ok) ? (
          <ul className="mt-1 space-y-0.5 text-xs text-red-700">
            {bulk.done.results.filter((x) => !x.ok).map((x) => (
              <li key={x.id}>{list.rows.find((r) => r.id === x.id)?.name ?? 'A float'}: {x.error}</li>
            ))}
          </ul>
        ) : null}
      </LiveRegion>
    );

  const cash = totals?.byCurrency ?? [];
  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Petty cash"
        intro="Cash kept for small payments, one float for each person looking after it."
        actions={
          <>
            {first.data.can.export ? <ExportLinks base="/api/admin/petty-cash/floats/export" query={floatFilterQuery({ ...filter, query: filter.query.trim() })} testId="float-download" /> : null}
            {first.data.can.manage ? <Link href="/admin/petty-cash/new" className={primaryClass}>New float</Link> : null}
          </>
        }
      />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'count', title: 'Floats', body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.count)}</span> },
          {
            key: 'cash',
            title: 'Cash held',
            body: (
              <span className="block space-y-0.5">
                {cash.map((c) => (
                  <span key={c.currency} className="block text-sm tabular-nums">
                    <span className="text-lg font-bold">{money(c.cash)}</span> <span className="text-fg-muted">{c.currency}</span>
                    <span className="block text-xs text-fg-muted">{money(c.toppedUpTo)} is the level they are topped up to</span>
                  </span>
                ))}
              </span>
            ),
          },
          {
            key: 'low',
            title: 'Below the minimum',
            pressLabel: 'Show the floats below their minimum',
            onPress: () => applyView('low'),
            ...(totals !== null && totals.low > 0 ? { tone: 'attention' as const } : {}),
            body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.low)}</span>,
          },
          {
            key: 'topup',
            title: 'Waiting for a top-up',
            pressLabel: 'Show the floats waiting for a top-up',
            onPress: () => applyView('topup'),
            ...(totals !== null && totals.waitingForTopUp > 0 ? { tone: 'warn' as const } : {}),
            body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.waitingForTopUp)}</span>,
          },
        ]}
      />
      {totalsFailed ? <Tell kind="error" title="The figures above could not be worked out. The list below is not affected." /> : null}

      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder="Name, code or who looks after it"
        inUse={narrowed}
        onClear={clear}
        main={
          <>
            <ChoicePicker
              label="State"
              source="petty-float-states"
              choice={picked.state ?? (filter.state === '' ? null : { id: filter.state, label: FLOAT_STATES[filter.state] })}
              onChoice={(c) => pick('state', c)}
              placeholder="Any state"
              clearable
            />
            <ChoicePicker label="Looked after by" source="petty-float-custodians" choice={picked.custodianId ?? null} onChoice={(c) => pick('custodianId', c)} placeholder="Anyone" clearable />
            <ChoicePicker label="Sort" source="petty-float-sorts" choice={picked.sort ?? { id: filter.sort, label: FLOAT_SORTS[filter.sort] }} onChoice={(c) => pick('sort', c)} clearable={false} />
          </>
        }
        more={
          <>
            <ChoicePicker label="Currency" source="petty-float-currencies" choice={picked.currency ?? null} onChoice={(c) => pick('currency', c)} placeholder="Any currency" clearable />
            {([['minCash', 'Cash at least'], ['maxCash', 'Cash at most']] as const).map(([k, label]) => (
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

      {first.data.can.manage ? (
        <BulkBar
          count={live.size}
          noun="float"
          error={bulk.error}
          result={bulkResult}
          onClear={() => {
            setTicked(new Set());
            setBulk((b) => ({ ...b, done: null, error: null }));
          }}
        >
          <button type="button" className={buttonClass} disabled={bulk.busy || eligible.on.length === 0} onClick={() => void run('on')}>
            Switch on{eligible.on.length === 0 ? '' : ` (${String(eligible.on.length)})`}
          </button>
          <button type="button" className={buttonClass} disabled={bulk.busy || eligible.off.length === 0} onClick={() => void run('off')}>
            Switch off{eligible.off.length === 0 ? '' : ` (${String(eligible.off.length)})`}
          </button>
        </BulkBar>
      ) : null}

      <DataList
        label="Floats"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/admin/petty-cash/${r.id}`}
        {...(first.data.can.manage
          ? {
              selection: { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shownIds)) },
              selectLabel: (r: FloatRow) => `Select float ${r.name}`,
            }
          : {})}
        sort={filter.sort}
        onSort={(key) => pick('sort', { id: key, label: FLOAT_SORTS[key as keyof typeof FLOAT_SORTS] })}
        loading={list.phase === 'loading'}
        empty={floatsUnfiltered(filter) ? 'There are no petty cash floats yet.' : 'No float matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.active && (r.low || r.waitingForTopUp > 0) ? 'attention' : undefined)}
      />
    </div>
  );
}
