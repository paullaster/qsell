'use client';

import Link from 'next/link';
import { use, useEffect, useMemo, useState } from 'react';
import { workflowBulkAction, workflowTotalsAction, workflowsPageAction, type WorkflowSummary } from '@/server/kernel/approvals/actions';
import { MODULE_LABELS } from '@/server/kernel/approvals/domain/triggers';
import { usePagedList } from '@/components/ui/usePagedList';
import { useWhen } from '@/components/business-time';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { BulkBar, ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { LoadFailed } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import { Chip, PageHeader, StatusChip, buttonClass, dangerButtonClass, primaryButtonClass } from './shared';

type FirstPage = Extract<Awaited<ReturnType<typeof workflowsPageAction>>, { ok: true }>;
type Totals = Extract<Awaited<ReturnType<typeof workflowTotalsAction>>, { ok: true }>['data'];
type Step = 'publish' | 'enable' | 'disable' | 'retire';

export function WorkflowListClient({ firstPage }: { firstPage: ReturnType<typeof workflowsPageAction> }) {
  const first = use(firstPage);
  return first.ok ? <Workflows first={first} /> : <LoadFailed error={first.error} />;
}

interface Filter {
  query: string;
  module: string;
  trigger: string;
  status: string;
  branchId: string;
  unpublished: boolean;
  sort: 'newest' | 'oldest' | 'code' | 'name';
}
const EMPTY: Filter = { query: '', module: '', trigger: '', status: '', branchId: '', unpublished: false, sort: 'newest' };
const SORTS: Record<Filter['sort'], string> = { newest: 'Changed, newest first', oldest: 'Changed, oldest first', code: 'Code', name: 'Name' };
const STATUS_WORDS: Record<string, string> = { enabled: 'In use', draft: 'Draft', disabled: 'Switched off', retired: 'Retired' };

const VIEWS: { id: string; label: string; set: Partial<Filter> }[] = [
  { id: 'all', label: 'All', set: {} },
  { id: 'enabled', label: 'In use', set: { status: 'enabled' } },
  { id: 'draft', label: 'Drafts', set: { status: 'draft' } },
  { id: 'unpublished', label: 'Unpublished changes', set: { unpublished: true } },
  { id: 'disabled', label: 'Switched off', set: { status: 'disabled' } },
  { id: 'retired', label: 'Retired', set: { status: 'retired' } },
];

const eligibleFor: Record<Step, (w: WorkflowSummary) => boolean> = {
  publish: (w) => w.status !== 'retired' && w.hasUnpublishedChanges && w.stepCount > 0,
  enable: (w) => w.status === 'disabled',
  disable: (w) => w.status === 'enabled',
  retire: (w) => w.status !== 'retired',
};
const WORDS: Record<Step, { button: string; title: string; sentence: string }> = {
  publish: { button: 'Publish', title: 'Publish', sentence: 'The draft becomes the version in force. Requests already in flight keep the version they started under.' },
  enable: { button: 'Switch on', title: 'Switch on', sentence: 'The workflow applies to new documents again.' },
  disable: { button: 'Switch off', title: 'Switch off', sentence: 'New documents no longer follow these workflows. Requests already in flight carry on.' },
  retire: { button: 'Retire', title: 'Retire', sentence: 'A retired workflow is out of use for good and cannot be published again.' },
};

interface Done {
  words: string;
  results: { id: string; name: string; ok: boolean; error?: string }[];
}
const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

function Workflows({ first }: { first: FirstPage }) {
  const when = useWhen();
  const [filter, setFilter] = useState<Filter>(EMPTY);
  const [picked, setPicked] = useState<Record<string, Choice | null>>({});
  const [totals, setTotals] = useState<Totals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Step | null>(null);
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [bulk, setBulk] = useState<{ busy: boolean; done: Done | null; error: string | null }>({ busy: false, done: null, error: null });

  const list = usePagedList<WorkflowSummary, Filter>({
    load: (f, cursor) => workflowsPageAction({ ...f, query: f.query.trim(), cursor }),
    filters: filter,
    initialPage: first,
  });

  const search = filter.query.trim();
  const scope = useMemo(() => JSON.stringify({ query: search, module: filter.module, trigger: filter.trigger, branchId: filter.branchId }), [search, filter.module, filter.trigger, filter.branchId]);
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      void workflowTotalsAction(JSON.parse(scope)).then((r) => {
        if (!live) return;
        setTotalsFailed(!r.ok);
        if (r.ok) setTotals(r.data);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [scope, stamp]);

  // A tick on a workflow no longer listed (the filter changed) is dropped, so a step never reaches one that is not on screen.
  const shown = new Set(list.rows.map((w) => w.id));
  const live = new Set([...ticked].filter((id) => shown.has(id)));
  const chosen = list.rows.filter((w) => live.has(w.id));
  const eligible = (step: Step) => chosen.filter(eligibleFor[step]);
  const allTicked = list.rows.length > 0 && list.rows.every((w) => live.has(w.id));
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const close = () => {
    setAsking(null);
    setReason({ code: '', text: '' });
  };
  const run = async (step: Step) => {
    const rows = eligible(step);
    if (rows.length === 0) return;
    setBulk({ busy: true, done: null, error: null });
    const res = await workflowBulkAction({ action: step, ids: rows.map((w) => w.id), reason });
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

  const patch = (p: Partial<Filter>) => setFilter((f) => ({ ...f, ...p }));
  const pick = (key: 'module' | 'trigger' | 'status' | 'branchId', c: Choice | null) => {
    setPicked((x) => ({ ...x, [key]: c }));
    patch({ [key]: c?.id ?? '' });
  };
  const narrowed = [filter.module, filter.trigger, filter.status, filter.branchId].filter((x) => x !== '').length + (filter.unpublished ? 1 : 0);
  const activeView = VIEWS.find((v) => v.id !== 'all' && Object.entries(v.set).every(([k, val]) => filter[k as keyof Filter] === val) && narrowed === Object.keys(v.set).length)?.id ?? (narrowed === 0 ? 'all' : '');
  const applyView = (id: string) => {
    const view = VIEWS.find((v) => v.id === id);
    if (view === undefined) return;
    setFilter({ ...EMPTY, query: filter.query, sort: filter.sort, ...view.set });
    setPicked({});
  };
  const exportParams = new URLSearchParams();
  for (const [k, v] of [['query', search], ['module', filter.module], ['trigger', filter.trigger], ['status', filter.status], ['branchId', filter.branchId]]) if (v !== '' && v !== undefined) exportParams.set(k, v);
  if (filter.unpublished) exportParams.set('unpublished', 'true');
  const exportQuery = exportParams.toString();
  const sortKey = filter.sort;

  const columns: Column<WorkflowSummary>[] = [
    { id: 'name', header: 'Workflow', card: 'title', sort: { asc: 'name' }, cell: (w) => (<><span className="block font-semibold text-fg-strong">{w.name}</span><span className="block font-mono text-xs font-normal text-fg-muted">{w.code}</span></>) },
    { id: 'module', header: 'Module', width: 'w-[11%]', card: 'subtitle', cell: (w) => MODULE_LABELS[w.module] ?? w.module },
    { id: 'trigger', header: 'When', width: 'w-[20%]', card: 'detail', cell: (w) => w.triggerLabel },
    { id: 'branch', header: 'Branch', width: 'w-[11%]', card: 'detail', cell: (w) => w.branchLabel ?? 'All branches' },
    { id: 'steps', header: 'Steps', width: 'w-[7%]', align: 'right', card: 'detail', cell: (w) => String(w.stepCount) },
    { id: 'changed', header: 'Changed', width: 'w-[14%]', card: 'detail', sort: { asc: 'oldest', desc: 'newest' }, cell: (w) => when(w.updatedAt) },
    { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (w) => (<span className="flex flex-wrap gap-1"><StatusChip status={w.status} />{w.hasUnpublishedChanges ? <Chip tone="amber">Unpublished changes</Chip> : null}</span>) },
  ];

  const stepButton = (step: Step, tone: 'primary' | 'plain' | 'danger') => {
    const n = eligible(step).length;
    return (
      <button key={step} type="button" className={{ primary: primaryButtonClass, danger: dangerButtonClass, plain: buttonClass }[tone]} disabled={bulk.busy || n === 0} onClick={() => setAsking((a) => (a === step ? null : step))}>
        {WORDS[step].button}…{n === 0 ? '' : ` (${String(n)})`}
      </button>
    );
  };
  const result =
    bulk.done === null ? undefined : (
      <div role="status" className="text-sm">
        <p className="font-semibold text-fg-strong">{bulk.done.results.filter((x) => x.ok).length} of {bulk.done.results.length} {bulk.done.results.length === 1 ? 'workflow' : 'workflows'} {bulk.done.words}.</p>
        {bulk.done.results.some((x) => !x.ok) ? (
          <ul className="mt-1 space-y-0.5 text-xs text-red-700">{bulk.done.results.filter((x) => !x.ok).map((x) => (<li key={x.id}>{x.name}: {x.error}</li>))}</ul>
        ) : null}
      </div>
    );

  return (
    <div className="w-full space-y-5">
      <PageHeader
        title="Approval workflows"
        actions={
          <>
            <ExportLinks base="/api/admin/approval-workflows/export" query={exportQuery} formats={['csv']} testId="workflows-download" />
            <Link href="/admin/settings/approvals/approvers" className={buttonClass}>Approvers</Link>
            <Link href="/admin/settings/approvals/switches" className={buttonClass}>Switches</Link>
            <Link href="/admin/settings/approvals/workflows/new" className={primaryButtonClass}>New workflow</Link>
          </>
        }
      >
        A workflow says when a document needs approval and who approves it, step by step. When several workflows match one document, all of them apply.
      </PageHeader>

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'all', title: 'Workflows', pressLabel: 'Show every workflow', onPress: () => applyView('all'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.total)}</span> },
          { key: 'enabled', title: 'In use', pressLabel: 'Show the workflows in use', onPress: () => applyView('enabled'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.enabled)}</span> },
          { key: 'draft', title: 'Drafts', pressLabel: 'Show the drafts', onPress: () => applyView('draft'), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.draft)}</span> },
          { key: 'unpublished', title: 'With unpublished changes', pressLabel: 'Show the workflows with unpublished changes', onPress: () => applyView('unpublished'), ...(totals !== null && totals.unpublished > 0 ? { tone: 'warn' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.unpublished)}</span> },
          { key: 'nosteps', title: 'With no approver step', ...(totals !== null && totals.noSteps > 0 ? { tone: 'attention' as const } : {}), body: <span className="text-2xl font-bold tabular-nums">{totals === null ? '' : whole(totals.noSteps)}</span> },
        ]}
      />
      {totalsFailed ? <p role="alert" className="text-sm text-red-700">The figures above could not be worked out. The list below is not affected.</p> : null}

      <QuickViews views={VIEWS} active={activeView} onPick={applyView} />

      <FilterPanel
        search={filter.query}
        onSearch={(query) => patch({ query })}
        searchPlaceholder="Workflow name or code"
        inUse={narrowed}
        onClear={() => { setFilter({ ...EMPTY, sort: filter.sort }); setPicked({}); }}
        main={
          <>
            <ChoicePicker label="Module" source="approval-modules" choice={picked.module ?? (filter.module === '' ? null : { id: filter.module, label: MODULE_LABELS[filter.module] ?? filter.module })} onChoice={(c) => pick('module', c)} placeholder="Any module" clearable />
            <ChoicePicker label="When" source="approval-triggers" choice={picked.trigger ?? null} onChoice={(c) => pick('trigger', c)} placeholder="Any situation" clearable />
            <ChoicePicker label="Sort" source="approval-workflow-sorts" choice={{ id: sortKey, label: SORTS[sortKey] }} onChoice={(c) => patch({ sort: (c?.id as Filter['sort'] | undefined) ?? 'newest' })} clearable={false} />
          </>
        }
        more={
          <>
            <ChoicePicker label="Status" source="approval-workflow-statuses" choice={filter.status === '' ? null : { id: filter.status, label: STATUS_WORDS[filter.status] ?? filter.status }} onChoice={(c) => pick('status', c)} placeholder="Any status" clearable />
            <ChoicePicker label="Branch" source="approval-branches" choice={picked.branchId ?? null} onChoice={(c) => pick('branchId', c)} placeholder="Any branch" clearable />
          </>
        }
      />

      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p>
      ) : null}

      <BulkBar count={live.size} noun="workflow" error={bulk.error} result={result} onClear={() => { setTicked(new Set()); close(); }}>
        {stepButton('publish', 'primary')}
        {stepButton('enable', 'plain')}
        {stepButton('disable', 'plain')}
        {stepButton('retire', 'danger')}
      </BulkBar>
      {asking !== null && live.size > 0 ? (
        <form
          className="space-y-3 rounded-xl border border-line bg-surface-raised p-3"
          aria-label={`${WORDS[asking].title} the chosen workflows`}
          onSubmit={(e) => {
            e.preventDefault();
            void run(asking);
          }}
        >
          <p className="text-sm text-fg">{WORDS[asking].sentence}</p>
          <ReasonField value={reason} onChange={setReason} source="approval-config-reasons" />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={asking === 'retire' ? dangerButtonClass : primaryButtonClass} disabled={bulk.busy || reason.code === ''}>
              {bulk.busy ? 'Working…' : `${WORDS[asking].title} ${String(eligible(asking).length)} ${eligible(asking).length === 1 ? 'workflow' : 'workflows'}`}
            </button>
            <button type="button" className={buttonClass} onClick={close}>Cancel</button>
          </div>
        </form>
      ) : null}

      <DataList
        label="Approval workflows"
        rows={list.rows}
        rowKey={(w) => w.id}
        columns={columns}
        href={(w) => `/admin/settings/approvals/workflows/${w.id}`}
        selection={{ ids: live, onToggle: toggle, onToggleAll: () => setTicked(allTicked ? new Set() : new Set(list.rows.map((w) => w.id))) }}
        selectLabel={(w) => `Select ${w.name}`}
        sort={sortKey}
        onSort={(key) => patch({ sort: key as Filter['sort'] })}
        loading={list.phase === 'loading'}
        empty={narrowed === 0 && search === '' ? 'No approval workflows yet. Until you publish one, every document goes ahead without approval. Create a workflow to require approval for large discounts, big orders, credit notes and more.' : 'No workflow matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(w) => (w.status === 'enabled' && w.stepCount === 0 ? 'attention' : undefined)}
        rowTestId="workflow-row"
      />
    </div>
  );
}
