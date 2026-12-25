'use client';

import Link from 'next/link';
import { use, useEffect, useId, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { customerBulkAction, customerRegisterAction, customerRegisterTotalsAction } from '@/server/domains/customers/register-actions';
import type { customerFieldsAction } from '@/server/domains/customers/manage-actions';
import type { CustomerListRow, CustomerTotals } from '@/server/domains/customers/customer-register';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { SegmentedChoice } from '@/components/ui/SegmentedChoice';
import { usePagedList } from '@/components/ui/usePagedList';
import { Chip, LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { useDate } from '@/components/business-time';
import { ProfilesPanel } from './ProfilesPanel';
import {
  ACCOUNT_WORDS,
  BLOCK_CHOICES,
  BLOCK_WORDS,
  CUSTOMER_SORTS,
  EMPTY_CUSTOMER_FILTER,
  blockedWords,
  customerFilterQuery,
  narrowedBy,
  type CustomerBulkStep,
  type CustomerFilter,
} from '@/lib/customer-register';
import type { Choice } from '@/lib/payment-options';

type First = Extract<Awaited<ReturnType<typeof customerRegisterAction>>, { ok: true }>;
type Fields = Awaited<ReturnType<typeof customerFieldsAction>>;

export function CustomerRegisterClient({ firstPage, fieldsPromise }: { firstPage: ReturnType<typeof customerRegisterAction>; fieldsPromise: ReturnType<typeof customerFieldsAction> }) {
  const first = use(firstPage);
  const fields = use(fieldsPromise);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Register first={first} fields={fields} />;
}

const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number): string => n.toLocaleString('en-KE', { maximumFractionDigits: 0 });

/** The views people ask for most, each one tap away. */
const VIEWS: { id: string; label: string; set: Partial<CustomerFilter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'owing', label: 'Owing money', set: { owing: true } },
  { id: 'over', label: 'Over their limit', set: { overLimit: true } },
  { id: 'blocked', label: 'Blocked', set: { blocked: 'any' } },
  { id: 'credit', label: 'Credit accounts', set: { accountType: 'credit' } },
  { id: 'cash', label: 'Cash accounts', set: { accountType: 'cash' } },
  { id: 'inactive', label: 'Inactive', set: { status: 'inactive' } },
];

interface BulkDone {
  words: string;
  results: { id: string; name: string; ok: boolean; error?: string }[];
}

function Register({ first, fields }: { first: First; fields: Fields }) {
  const uid = useId();
  const date = useDate();
  const [tab, setTab] = useState<'customers' | 'profiles'>('customers');
  const [newProfile, setNewProfile] = useState(0);
  const [filter, setFilter] = useState<CustomerFilter>(EMPTY_CUSTOMER_FILTER);
  // What the pickers show for the chosen values; the filter itself holds only the ids.
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<CustomerTotals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<'block' | 'group' | null>(null);
  const [blockKind, setBlockKind] = useState<string>('all');
  const [group, setGroup] = useState<Choice | null>(null);
  const [bulk, setBulk] = useState<{ busy: boolean; done: BulkDone | null; error: string | null }>({ busy: false, done: null, error: null });

  const patch = (p: Partial<CustomerFilter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'accountType' | 'blocked' | 'status' | 'profileId' | 'groupId' | 'sort', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? (key === 'sort' ? 'newest' : '') });
  };
  const chosen = (key: 'accountType' | 'blocked' | 'status', words: (id: string) => string): Choice | null => picked[key] ?? (filter[key] === '' ? null : { id: filter[key], label: words(filter[key]) });

  const query = filter.query.trim();
  const list = usePagedList<CustomerListRow, CustomerFilter>({
    load: async (f, cursor) => {
      const res = await customerRegisterAction({ ...f, cursor });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.nextCursor } } : res;
    },
    filters: { ...filter, query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
  });

  // A tick on a customer that is no longer listed (the filter changed) is dropped, so a step never reaches a customer that is not on screen.
  const shown = new Set(list.rows.map((r) => r.id));
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allTicked = list.rows.length > 0 && list.rows.every((r) => live.has(r.id));

  const signature = JSON.stringify({ ...filter, sort: 'newest', query });
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => {
      void customerRegisterTotalsAction(JSON.parse(signature)).then((r) => {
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

  const narrowed = narrowedBy(filter);
  const activeView = useMemo(
    () => VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof CustomerFilter] === val) && narrowedBy(filter) === Object.keys(v.set).length)?.id ?? (narrowed === 0 ? 'all' : ''),
    [filter, narrowed],
  );
  const clear = () => {
    setFilter({ ...EMPTY_CUSTOMER_FILTER, sort: filter.sort });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    // A view narrows on top of what was typed: the search stays.
    setFilter({ ...EMPTY_CUSTOMER_FILTER, sort: filter.sort, query: filter.query, ...view.set });
    setPicked((x) => ({ sort: x.sort ?? null }));
  };

  const run = async (step: CustomerBulkStep) => {
    if (live.size === 0) return;
    setBulk({ busy: true, done: null, error: null });
    const res = await customerBulkAction({ step, ids: [...live], ...(step === 'block' ? { block: blockKind } : {}), ...(step === 'add_to_group' ? { groupId: group?.id ?? '' } : {}) });
    if (!res.ok) {
      setBulk({ busy: false, done: null, error: res.error });
      return;
    }
    // What could not take the step stays ticked, so it can be seen and dealt with.
    setTicked(new Set(res.data.results.filter((x) => !x.ok).map((x) => x.id)));
    setBulk({ busy: false, done: { words: res.data.words, results: res.data.results }, error: null });
    setAsking(null);
    list.reload();
    setStamp((n) => n + 1);
  };

  const columns: Column<CustomerListRow>[] = [
    {
      id: 'customer',
      header: 'Customer',
      card: 'title',
      sort: { asc: 'name', desc: 'name_desc' },
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.name}</span>
          <span className="block font-mono text-xs font-normal break-all text-fg-muted">{r.buyerKraPin === null ? r.number : `${r.number} · ${r.buyerKraPin}`}</span>
        </>
      ),
    },
    {
      id: 'contact',
      header: 'Contact',
      width: 'w-[18%]',
      card: 'subtitle',
      cell: (r) => (
        <>
          {r.phone === null ? null : <span className="block tabular-nums">{r.phone}</span>}
          {r.email === null ? null : <span className="block text-xs font-normal break-all text-fg-muted">{r.email}</span>}
        </>
      ),
    },
    {
      id: 'status',
      header: 'Account',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <Chip tone={r.accountType === 'credit' ? 'sky' : 'gray'}>{ACCOUNT_WORDS[r.accountType] ?? r.accountType}</Chip>
          {r.blocked === 'none' ? null : <Chip tone="red">{blockedWords(r.blocked)}</Chip>}
          {r.isActive ? null : <Chip tone="gray">Inactive</Chip>}
          {r.isWalkIn ? <Chip tone="gray">Walk-in</Chip> : null}
        </span>
      ),
    },
    {
      id: 'balance',
      header: 'Balance',
      width: 'w-[16%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'owing' },
      cell: (r) => (
        <span className="font-mono tabular-nums">
          <span className={`block font-bold ${r.overLimit ? 'text-red-700' : 'text-fg-strong'}`}>{money(r.balance)}</span>
          {r.accountType === 'credit' ? <span className="block font-sans text-xs font-normal text-fg-muted">Limit {money(r.creditLimit)}</span> : null}
          {r.overLimit ? <span className="block font-sans text-xs font-normal text-red-700">Over the limit</span> : null}
        </span>
      ),
    },
    { id: 'opened', header: 'Opened', width: 'w-[12%]', card: 'detail', sort: { asc: 'oldest', desc: 'newest' }, cell: (r) => <span className="whitespace-nowrap">{date(r.createdAt)}</span> },
  ];

  const bulkResult =
    bulk.done === null ? undefined : (
      <div role="status" className="text-sm">
        <p className="font-semibold text-fg-strong">
          {bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length} {bulk.done.results.length === 1 ? 'customer was' : 'customers were'} {bulk.done.words}.
        </p>
        {bulk.done.results.some((x) => !x.ok) ? (
          <ul className="mt-1 space-y-0.5 text-xs text-red-700">
            {bulk.done.results.filter((x) => !x.ok).map((x) => (
              <li key={x.id}>
                {x.name === '' ? 'A customer' : x.name}: {x.error}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );

  const can = first.data.can;
  const newCustomer = can.create ? (
    <Link href="/admin/customers/new" className={`${primaryClass} gap-1.5`}>
      <Plus className="size-4" aria-hidden />
      New customer
    </Link>
  ) : null;
  const newProfileButton = (
    <button type="button" className={`${primaryClass} gap-1.5`} onClick={() => setNewProfile((n) => n + 1)}>
      <Plus className="size-4" aria-hidden />
      New profile
    </button>
  );
  const headerAction = tab === 'customers' ? newCustomer : newProfileButton;
  const profiles = fields.ok ? <ProfilesPanel fields={fields.data} openNew={newProfile} /> : <LoadFailed error={fields.error} />;
  const exportQuery = customerFilterQuery({ ...filter, query });
  const tile = (n: number | undefined) => <span className="text-2xl font-bold tabular-nums">{n === undefined ? '' : whole(n)}</span>;

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Customers"
        actions={
          <>
            {tab === 'customers' && can.export ? <ExportLinks base="/api/admin/customers/export" query={exportQuery} testId="customers-download" /> : null}
            {headerAction}
          </>
        }
      />

      <div role="tablist" aria-label="Customers and profiles" className="flex gap-2 border-b border-line">
        {(['customers', 'profiles'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-10 cursor-pointer border-b-2 px-3 py-2 text-sm capitalize ${tab === key ? 'border-indigo-500 text-fg-strong' : 'border-transparent text-fg-muted'}`}
          >
            {key}
          </button>
        ))}
      </div>

      {tab === 'profiles' ? profiles : null}

      {tab === 'customers' ? (
        <>
          <FigureTiles
            label="Figures for this list"
            tiles={[
              {
                key: 'count',
                title: 'Customers',
                body: (
                  <>
                    {tile(totals?.count)}
                    {totals === null ? null : (
                      <span className="block text-xs text-fg-muted">
                        {whole(totals.credit)} credit, {whole(totals.cash)} cash
                      </span>
                    )}
                  </>
                ),
              },
              {
                key: 'owed',
                title: 'Owed to us',
                pressLabel: 'Show the customers who owe money',
                onPress: () => applyView('owing'),
                body: (
                  <>
                    <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : money(totals.owed)}</span>
                    {totals === null ? null : <span className="block text-xs text-fg-muted">{whole(totals.owingCount)} owing</span>}
                  </>
                ),
              },
              {
                key: 'over',
                title: 'Over their limit',
                pressLabel: 'Show the customers over their credit limit',
                onPress: () => applyView('over'),
                ...(totals !== null && totals.overLimit > 0 ? { tone: 'attention' as const } : {}),
                body: tile(totals?.overLimit),
              },
              {
                key: 'blocked',
                title: 'Blocked',
                pressLabel: 'Show the blocked customers',
                onPress: () => applyView('blocked'),
                ...(totals !== null && totals.blocked > 0 ? { tone: 'warn' as const } : {}),
                body: tile(totals?.blocked),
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
            onSearch={(q) => patch({ query: q })}
            searchPlaceholder="Name, number, phone, email or tax PIN"
            inUse={narrowed}
            onClear={clear}
            main={
              <>
                <ChoicePicker label="Account" source="customer-account-types" choice={chosen('accountType', (id) => ACCOUNT_WORDS[id] ?? id)} onChoice={(c) => pick('accountType', c)} placeholder="Any account" clearable />
                <ChoicePicker label="Blocked" source="customer-register-blocks" choice={chosen('blocked', (id) => BLOCK_WORDS[id] ?? id)} onChoice={(c) => pick('blocked', c)} placeholder="Any" clearable />
                <ChoicePicker label="Sort" source="customer-register-sorts" choice={picked.sort ?? { id: filter.sort, label: CUSTOMER_SORTS[filter.sort] }} onChoice={(c) => pick('sort', c)} clearable={false} />
              </>
            }
            more={
              <>
                <ChoicePicker label="Status" source="customer-register-statuses" choice={chosen('status', (id) => (id === 'active' ? 'Active' : 'Inactive'))} onChoice={(c) => pick('status', c)} placeholder="Active or inactive" clearable />
                <ChoicePicker label="Profile" source="customer-profiles" choice={picked.profileId ?? null} onChoice={(c) => pick('profileId', c)} placeholder="Any profile" clearable />
                <ChoicePicker label="Customer group" source="customer-register-groups" choice={picked.groupId ?? null} onChoice={(c) => pick('groupId', c)} placeholder="Any group" clearable />
                <div className="hidden xl:block" />
                {(
                  [
                    ['createdFrom', 'Opened from'],
                    ['createdTo', 'Opened to'],
                  ] as const
                ).map(([k, label]) => (
                  <div key={k}>
                    <label htmlFor={`${uid}-${k}`} className="mb-1 block text-xs font-semibold text-fg">
                      {label}
                    </label>
                    <input id={`${uid}-${k}`} type="date" className={fieldClass} value={filter[k]} onChange={(e) => patch({ [k]: e.target.value })} />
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
            noun="customer"
            error={bulk.error}
            result={bulkResult}
            onClear={() => {
              setTicked(new Set());
              setAsking(null);
              setBulk({ busy: false, done: null, error: null });
            }}
          >
            {can.update ? (
              <>
                <button type="button" className={buttonClass} disabled={bulk.busy} onClick={() => setAsking((a) => (a === 'block' ? null : 'block'))}>
                  Block…
                </button>
                <button type="button" className={buttonClass} disabled={bulk.busy} onClick={() => void run('unblock')}>
                  Unblock
                </button>
                <button type="button" className={buttonClass} disabled={bulk.busy} onClick={() => void run('deactivate')}>
                  Make inactive
                </button>
                <button type="button" className={buttonClass} disabled={bulk.busy} onClick={() => void run('activate')}>
                  Make active
                </button>
              </>
            ) : null}
            {can.groups ? (
              <button type="button" className={buttonClass} disabled={bulk.busy} onClick={() => setAsking((a) => (a === 'group' ? null : 'group'))}>
                Add to a group…
              </button>
            ) : null}
          </BulkBar>
          {asking === 'block' && live.size > 0 ? (
            <form
              className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-raised p-3"
              aria-label="Block the chosen customers"
              onSubmit={(e) => {
                e.preventDefault();
                void run('block');
              }}
            >
              <SegmentedChoice label="What the block stops" value={blockKind} options={BLOCK_CHOICES.map((b) => ({ value: b.id, label: b.label }))} onChange={setBlockKind} />
              <button type="submit" className={primaryClass} disabled={bulk.busy}>
                {bulk.busy ? 'Blocking…' : `Block ${String(live.size)} ${live.size === 1 ? 'customer' : 'customers'}`}
              </button>
            </form>
          ) : null}
          {asking === 'group' && live.size > 0 ? (
            <form
              className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-raised p-3"
              aria-label="Add the chosen customers to a group"
              onSubmit={(e) => {
                e.preventDefault();
                void run('add_to_group');
              }}
            >
              <div className="min-w-64 flex-1">
                <ChoicePicker label="Customer group" source="customer-register-groups" choice={group} onChoice={setGroup} placeholder="Choose a group" clearable={false} />
              </div>
              <button type="submit" className={primaryClass} disabled={bulk.busy || group === null}>
                {bulk.busy ? 'Adding…' : `Add ${String(live.size)} ${live.size === 1 ? 'customer' : 'customers'}`}
              </button>
            </form>
          ) : null}

          <DataList
            label="Customers"
            rows={list.rows}
            rowKey={(r) => r.id}
            rowTestId="customer-row"
            columns={columns}
            href={(r) => `/admin/customers/${r.id}`}
            selection={{ ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(shown)) }}
            selectLabel={(r) => `Select ${r.name}`}
            sort={filter.sort}
            onSort={(key) => pick('sort', { id: key, label: CUSTOMER_SORTS[key as keyof typeof CUSTOMER_SORTS] })}
            loading={list.phase === 'loading'}
            empty={query === '' && narrowed === 0 ? 'No customers yet.' : 'No customer matches that.'}
            onMore={list.cursor === null ? undefined : list.loadMore}
            moreBusy={list.phase === 'more'}
            rowTone={(r) => (r.overLimit || r.blocked !== 'none' ? 'attention' : undefined)}
          />
        </>
      ) : null}
    </div>
  );
}
