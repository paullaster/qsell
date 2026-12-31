'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { use, useEffect, useId, useRef, useState } from 'react';
import { onCreated } from '@/components/ui/autocomplete/created-events';
import { listVendorsAction, vendorTotalsAction } from '@/server/domains/vendors/actions';
import { vendorStandingBulkAction } from '@/server/domains/vendors/admin-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { usePagedList } from '@/components/ui/usePagedList';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { VENDOR_STATUS, VENDOR_BLOCK } from '@/lib/vendor-forms';
import type { Choice } from '@/lib/payment-options';
import { Chip, Field, LoadFailed, PageHeader, buttonClass, dangerClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';

type First = Extract<Awaited<ReturnType<typeof listVendorsAction>>, { ok: true }>;
type Row = First['data']['rows'][number];
type Totals = Extract<Awaited<ReturnType<typeof vendorTotalsAction>>, { ok: true }>['data'];
type Step = 'suspend' | 'reinstate' | 'block' | 'unblock' | 'archive' | 'restore' | 'delete';

export function VendorsClient({ initialPromise }: { initialPromise: ReturnType<typeof listVendorsAction> }) {
  const res = use(initialPromise);
  return res.ok ? <VendorsView first={res} /> : <LoadFailed error={res.error} />;
}

const statusOf = (s: string) => VENDOR_STATUS[s] ?? { label: s, tone: 'gray' as const };
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

function Chips({ row }: { row: Row }) {
  const state = statusOf(row.status);
  return (
    <span className="flex flex-wrap gap-1">
      <Chip tone={state.tone}>{state.label}</Chip>
      {row.block === 'none' ? null : <Chip tone="red">{VENDOR_BLOCK[row.block] ?? row.block}</Chip>}
    </span>
  );
}

interface Filter {
  q: string;
  status: string;
  view: '' | 'blocked';
}
const EMPTY: Filter = { q: '', status: '', view: '' };

const VIEWS: { id: string; label: string; set: Partial<Filter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'active', label: 'Active', set: { status: 'active' } },
  { id: 'registered', label: 'Registered', set: { status: 'registered' } },
  { id: 'suspended', label: 'Suspended', set: { status: 'suspended' } },
  { id: 'blocked', label: 'Blocked', set: { view: 'blocked' } },
  { id: 'archived', label: 'Archived', set: { status: 'archived' } },
];

const eligibleFor: Record<Step, (r: Row) => boolean> = {
  suspend: (r) => r.status === 'active',
  reinstate: (r) => r.status === 'suspended',
  block: (r) => r.status !== 'archived',
  unblock: (r) => r.block !== 'none',
  archive: (r) => r.status !== 'archived' && r.status !== 'profile_submitted' && r.status !== 'under_review',
  restore: (r) => r.status === 'archived',
  delete: (r) => r.number === null && r.status !== 'active' && r.status !== 'suspended' && r.status !== 'archived',
};
const NEEDS_REASON: readonly Step[] = ['suspend', 'block', 'archive'];
const ASK: Record<'suspend' | 'block' | 'archive' | 'delete', { title: string; sentence: string }> = {
  suspend: { title: 'Suspend', sentence: 'Nothing new is bought from a suspended vendor. You can reinstate it at any time.' },
  block: { title: 'Block', sentence: 'A block stops payments, or every new document. You can lift it at any time.' },
  archive: { title: 'Archive', sentence: 'An archived vendor is out of use and has no portal access. One that is owed money, or has a bank change waiting, is refused.' },
  delete: { title: 'Delete', sentence: 'A vendor with no records is removed for good. One that has any is refused and stays on file; archive it instead.' },
};

interface Done {
  words: string;
  results: { id: string; name: string; ok: boolean; error?: string }[];
}

function VendorsView({ first }: { first: First }) {
  const uid = useId();
  const router = useRouter();
  const pathname = usePathname();
  const added = useRef<string | null>(null);
  useEffect(() => onCreated('vendor', (vendor) => { added.current = vendor.id; }), []);
  // A vendor added from this list is opened once the window that made it has closed over the list.
  useEffect(() => {
    if (added.current !== null && pathname === '/admin/vendors') {
      const id = added.current;
      added.current = null;
      router.push(`/admin/vendors/${id}`);
    }
  }, [pathname, router]);

  const can = first.data.can;
  const [filter, setFilter] = useState<Filter>(EMPTY);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Step | null>(null);
  const [reason, setReason] = useState<Choice | null>(null);
  const [kind, setKind] = useState<Choice | null>(null);
  const [text, setText] = useState('');
  const [bulk, setBulk] = useState<{ busy: boolean; done: Done | null; error: string | null }>({ busy: false, done: null, error: null });

  const list = usePagedList<Row, Filter>({
    load: async (f, cursor) => {
      const res = await listVendorsAction({ q: f.q.trim(), status: f.status, view: f.view, before: cursor === null ? null : (JSON.parse(cursor) as { createdAt: string; id: string }) });
      return res.ok ? { ok: true as const, data: { rows: res.data.rows, nextCursor: res.data.next === null ? null : JSON.stringify(res.data.next) } } : res;
    },
    filters: filter,
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.next === null ? null : JSON.stringify(first.data.next) } },
  });

  const search = filter.q.trim();
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      void vendorTotalsAction({ q: search }).then((r) => {
        if (!live) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [search, stamp]);

  // A tick on a vendor that is no longer listed (the filter changed) is dropped, so a step never reaches one that is not on screen.
  const shown = new Set(list.rows.map((r) => r.id));
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const chosen = list.rows.filter((r) => live.has(r.id));
  const eligible = (step: Step) => chosen.filter(eligibleFor[step]);
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allTicked = list.rows.length > 0 && list.rows.every((r) => live.has(r.id));

  const close = () => {
    setAsking(null);
    setReason(null);
    setKind(null);
    setText('');
  };
  const run = async (step: Step) => {
    const rows = eligible(step);
    if (rows.length === 0) return;
    setBulk({ busy: true, done: null, error: null });
    const res = await vendorStandingBulkAction({ action: step, ids: rows.map((r) => r.id), block: kind?.id, reason: { code: reason?.id ?? '', text } });
    if (!res.ok) {
      setBulk({ busy: false, done: null, error: res.error });
      return;
    }
    setTicked(new Set(res.data.results.filter((x) => !x.ok).map((x) => x.id)));
    setBulk({ busy: false, done: res.data, error: null });
    close();
    list.reload();
    setStamp((n) => n + 1);
  };

  const narrowed = (filter.q.trim() === '' ? 0 : 1) + (filter.status === '' ? 0 : 1) + (filter.view === '' ? 0 : 1);
  const activeView =
    VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof Filter] === val) && narrowed - (filter.q.trim() === '' ? 0 : 1) === Object.keys(v.set).length)?.id ??
    (narrowed - (filter.q.trim() === '' ? 0 : 1) === 0 ? 'all' : '');
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view !== undefined) setFilter({ ...EMPTY, q: filter.q, ...view.set });
  };
  const exportQuery = new URLSearchParams({ ...(search === '' ? {} : { q: search }), ...(filter.status === '' ? {} : { status: filter.status }), ...(filter.view === '' ? {} : { view: filter.view }) }).toString();
  const needsComment = reason?.meta?.requiresComment === '1';

  const columns: Column<Row>[] = [
    { id: 'vendor', header: 'Vendor', card: 'title', cell: (r) => (<><span className="block font-semibold text-fg-strong">{r.legalName}</span>{r.tradingName === null || r.tradingName === r.legalName ? null : <span className="block text-xs font-normal text-fg-muted">{r.tradingName}</span>}</>) },
    { id: 'number', header: 'Number', width: 'w-[12%]', card: 'subtitle', cell: (r) => r.number },
    { id: 'email', header: 'Email', width: 'w-[26%]', card: 'detail', cell: (r) => r.email },
    { id: 'phone', header: 'Phone', width: 'w-[14%]', card: 'detail', cell: (r) => r.phone },
    { id: 'status', header: 'Status', width: 'w-[18%]', card: 'status', cell: (r) => <Chips row={r} /> },
  ];

  const stepButton = (step: Step, label: string, may: boolean, tone: 'primary' | 'plain' | 'danger' = 'plain') => {
    const n = eligible(step).length;
    if (!may) return null;
    const needsForm = step === 'suspend' || step === 'block' || step === 'archive' || step === 'delete';
    return (
      <button
        key={step}
        type="button"
        className={{ primary: primaryClass, danger: dangerClass, plain: buttonClass }[tone]}
        disabled={bulk.busy || n === 0}
        onClick={() => (needsForm ? setAsking((a) => (a === step ? null : step)) : void run(step))}
      >
        {label}{needsForm ? '…' : ''}{n === 0 ? '' : ` (${String(n)})`}
      </button>
    );
  };

  const result =
    bulk.done === null ? undefined : (
      <LiveRegion as="div" kind="status" className="text-sm">
        <p className="font-semibold text-fg-strong">
          {bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length} {bulk.done.results.length === 1 ? 'vendor' : 'vendors'} {bulk.done.words}.
        </p>
        {bulk.done.results.some((x) => !x.ok) ? (
          <ul className="mt-1 space-y-0.5 text-xs text-red-700">
            {bulk.done.results.filter((x) => !x.ok).map((x) => (<li key={x.id}>{x.name}: {x.error}</li>))}
          </ul>
        ) : null}
      </LiveRegion>
    );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Vendors"
        intro="The businesses you buy from. A vendor registers itself in the vendor portal and is reviewed before it becomes active; you can also add one yourself."
        actions={
          <>
            {can.export ? <ExportLinks base="/api/admin/vendors/export" query={exportQuery} formats={['csv']} testId="vendors-download" /> : null}
            {can.create ? <Link href="/admin/vendors/new" className={primaryClass}>Add a vendor</Link> : null}
          </>
        }
      />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'all', title: 'Vendors', pressLabel: 'Show every vendor', onPress: () => applyView('all'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.total)}</span> },
          { key: 'waiting', title: 'Waiting to be approved', ...(totals !== null && totals.waiting > 0 ? { tone: 'warn' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.waiting)}</span> },
          { key: 'active', title: 'Active', pressLabel: 'Show the active vendors', onPress: () => applyView('active'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.active)}</span> },
          { key: 'blocked', title: 'Blocked or suspended', pressLabel: 'Show the blocked vendors', onPress: () => applyView('blocked'), ...(totals !== null && totals.blocked + totals.suspended > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.blocked + totals.suspended)}</span> },
        ]}
      />
      {totalsFailed ? <Tell kind="error" title="The figures above could not be worked out. The list below is not affected." /> : null}

      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.q}
        onSearch={(q) => setFilter((f) => ({ ...f, q }))}
        searchPlaceholder="Name, vendor number, email or tax ID"
        inUse={narrowed}
        onClear={() => setFilter(EMPTY)}
        main={
          <ChoicePicker
            label="Status"
            source="vendor-statuses"
            choice={filter.status === '' ? null : { id: filter.status, label: statusOf(filter.status).label }}
            onChoice={(c) => setFilter((f) => ({ ...f, status: c?.id ?? '' }))}
            placeholder="Any status"
            clearable
          />
        }
      />

      {list.phase === 'error' ? (
        <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} />
      ) : null}

      <BulkBar count={live.size} noun="vendor" error={bulk.error} result={result} onClear={() => { setTicked(new Set()); close(); }}>
        {stepButton('suspend', 'Suspend', can.suspend)}
        {stepButton('reinstate', 'Reinstate', can.suspend, 'primary')}
        {stepButton('block', 'Block', can.block)}
        {stepButton('unblock', 'Lift the block', can.block)}
        {stepButton('archive', 'Archive', can.archive)}
        {stepButton('restore', 'Restore', can.archive)}
        {stepButton('delete', 'Delete', can.delete, 'danger')}
        {can.suspend || can.block || can.archive || can.delete ? null : <span className="text-sm text-fg-muted">Suspending, blocking, archiving or deleting needs the matching permission. An administrator gives it under Users and Access.</span>}
      </BulkBar>
      {asking !== null && live.size > 0 && (asking === 'suspend' || asking === 'block' || asking === 'archive' || asking === 'delete') ? (
        <form
          className="space-y-3 rounded-xl border border-line bg-surface-raised p-3"
          aria-label={`${ASK[asking].title} the chosen vendors`}
          onSubmit={(e) => {
            e.preventDefault();
            void run(asking);
          }}
        >
          <p className="text-sm text-fg">{ASK[asking].sentence}</p>
          {NEEDS_REASON.includes(asking) ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {asking === 'block' ? <ChoicePicker label="Block" source="vendor-block-kinds" choice={kind} onChoice={setKind} clearable={false} required placeholder="Choose what to block…" /> : null}
              <ChoicePicker label="Reason" source="vendor-standing-reasons" choice={reason} onChoice={setReason} clearable={false} required placeholder="Choose a reason…" />
              <Field id={`${uid}-why`} label={needsComment ? 'Explain (required)' : 'Comment (optional)'} hint="Kept with your name and the time.">
                <input id={`${uid}-why`} value={text} onChange={(e) => setText(e.target.value)} className={fieldClass} required={needsComment} maxLength={500} autoComplete="off" />
              </Field>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={asking === 'archive' || asking === 'delete' ? dangerClass : primaryClass}
              disabled={bulk.busy || (reason === null && NEEDS_REASON.includes(asking)) || (asking === 'block' && kind === null)}
            >
              {bulk.busy ? 'Working…' : `${ASK[asking].title} ${String(eligible(asking).length)} ${eligible(asking).length === 1 ? 'vendor' : 'vendors'}`}
            </button>
            <button type="button" className={buttonClass} onClick={close}>Cancel</button>
          </div>
        </form>
      ) : null}

      <DataList
        label="Vendors"
        rows={list.rows}
        rowKey={(r) => r.id}
        columns={columns}
        href={(r) => `/admin/vendors/${r.id}`}
        selection={can.suspend || can.block || can.archive || can.delete ? { ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(list.rows.map((r) => r.id))) } : undefined}
        selectLabel={(r) => `Select ${r.legalName}`}
        loading={list.phase === 'loading'}
        empty={narrowed === 0 ? 'No vendors yet.' : 'No vendor matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.block !== 'none' ? 'attention' : undefined)}
        rowTestId="vendor-row"
        from="2xl"
      />
    </div>
  );
}
