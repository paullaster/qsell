'use client';

import { Tell } from '@/components/feedback/Tell';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useCompanyCurrency } from '@/components/company-currency';
import Link from 'next/link';
import { use, useEffect, useId, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardCheck } from 'lucide-react';
import {
  approveEntryAction,
  type builtInPendingAction,
  getRequestDetailAction,
  inboxCountsAction,
  inboxPageAction,
  rejectEntryAction,
  requestHistoryAction,
  requestLinesAction,
  type ApprovalLinesView,
  type InboxItem,
  type RequestDetail,
} from '@/server/kernel/approvals/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { useServerRead } from '@/components/ui/useServerRead';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { ActivityDisclosure, type ActivityPage } from '@/components/ui/ActivityDisclosure';
import { DocumentLines } from '@/components/ui/DocumentLines';
import { Modal } from '@/components/ui/Modal';
import { SkeletonForm } from '@/components/ui/Skeletons';
import { LoadFailed, PageHeader } from '@/components/ui/screen-kit';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import { Chip, StatusChip, When, actionLabel, buttonClass, dangerButtonClass, fieldClass, labelClass, money, primaryButtonClass } from './shared';

import { has, orElse } from '@/lib/values';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { dayOf } from '@/lib/business-time-format';
import { isMySort, MY_SORTS, type MySort } from '@/lib/my-requests';
import { approvalDocumentHref } from '@/lib/approval-documents';
import type { Choice } from '@/lib/payment-options';
import type { TimelineItem, TimelineTone } from '@/components/ui/Timeline';

type FirstPage = Extract<Awaited<ReturnType<typeof inboxPageAction>>, { ok: true }>;
type Counts = Extract<Awaited<ReturnType<typeof inboxCountsAction>>, { ok: true }>['data'];

interface Props {
  firstPage: ReturnType<typeof inboxPageAction>;
  counts: ReturnType<typeof inboxCountsAction>;
  builtIn: ReturnType<typeof builtInPendingAction>;
}

export function ApprovalInboxClient({ firstPage, counts, builtIn }: Props) {
  const first = use(firstPage);
  const total = use(counts);
  const waitingWithoutWorkflow = use(builtIn);
  if (!first.ok) return <LoadFailed error={first.error} />;
  if (!total.ok) return <LoadFailed error={total.error} />;
  return (
    <div className="space-y-6">
      <Inbox first={first} initialCounts={total.data} />
      {waitingWithoutWorkflow.ok ? <WithoutWorkflow items={waitingWithoutWorkflow.data.items} /> : null}
    </div>
  );
}

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });
const VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'overdue', label: 'Overdue' },
] as const;

interface InboxFilter {
  query: string;
  overdueOnly: boolean;
  sort: MySort;
}

function Inbox({ first, initialCounts }: { first: FirstPage; initialCounts: Counts }) {
  const currency = useCompanyCurrency() ?? '';
  const [search, setSearch] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [sort, setSort] = useState<MySort>('newest');
  const [sortChoice, setSortChoice] = useState<Choice | null>(null);
  const [counts, setCounts] = useState(initialCounts);
  const [reviewing, setReviewing] = useState<InboxItem | null>(null);
  const query = useDebouncedValue(search.trim());

  const list = usePagedList<InboxItem, InboxFilter>({
    load: (filters, cursor) => inboxPageAction({ ...filters, cursor }),
    filters: { query, overdueOnly, sort },
    initialPage: first,
  });

  // After a decision the next document waiting is opened, so a queue is cleared without going back to the list.
  const done = () => {
    const at = reviewing === null ? -1 : list.rows.findIndex((r) => r.entryId === reviewing.entryId);
    setReviewing(at < 0 ? null : (list.rows[at + 1] ?? list.rows[at - 1] ?? null));
    list.reload();
    void inboxCountsAction().then((fresh) => {
      if (fresh.ok) setCounts(fresh.data);
    });
  };
  const reviewAt = reviewing === null ? -1 : list.rows.findIndex((r) => r.entryId === reviewing.entryId);
  const step = (by: number) => {
    const to = list.rows[reviewAt + by];
    if (to !== undefined) setReviewing(to);
  };

  const pickSort = (c: Choice | null) => {
    setSortChoice(c);
    setSort(c !== null && isMySort(c.id) ? c.id : 'newest');
  };
  const sortBy = (key: string) => pickSort(isMySort(key) ? { id: key, label: MY_SORTS[key] } : null);

  const columns: Column<InboxItem>[] = [
    {
      id: 'document',
      header: 'Document',
      card: 'title',
      cell: (r) => (
        <>
          <span className="block font-semibold text-fg-strong">{r.documentTitle ?? r.triggerLabel}</span>
          {r.documentLines.length === 0 ? null : <span className="block text-xs font-normal text-fg-muted">{r.documentLines.join(' · ')}</span>}
        </>
      ),
    },
    { id: 'by', header: 'Asked by', width: 'w-[14%]', card: 'subtitle', cell: (r) => (has(r.requestedByName) ? r.requestedByName : null) },
    {
      id: 'since',
      header: 'Waiting since',
      width: 'w-[14%]',
      sort: { asc: 'oldest', desc: 'newest' },
      cell: (r) => <When iso={r.waitingSince} />,
    },
    {
      id: 'amount',
      header: 'Amount',
      width: 'w-[14%]',
      align: 'right',
      card: 'end',
      sort: { asc: 'smallest', desc: 'largest' },
      cell: (r) => (r.amount === 0 || r.documentLines.some((l) => l.startsWith('Amount')) ? null : <span className="font-mono tabular-nums">{money(r.amount, currency)}</span>),
    },
    {
      id: 'marks',
      header: 'Note',
      width: 'w-[16%]',
      card: 'status',
      cell: (r) =>
        r.overdue || has(r.onBehalfOfName) || r.handedOver ? (
          <span className="flex flex-wrap gap-1.5">
            {r.overdue ? <Chip tone="red">Overdue</Chip> : null}
            {has(r.onBehalfOfName) ? <Chip tone="sky">Covering for {r.onBehalfOfName}</Chip> : null}
            {r.handedOver ? <Chip tone="amber">Handed over to you</Chip> : null}
          </span>
        ) : null,
    },
    {
      id: 'steps',
      header: 'Steps',
      width: 'w-[8%]',
      card: 'end',
      cell: (r) => <RowActions subject={r.documentTitle ?? r.triggerLabel} actions={[{ id: 'review', label: 'Review', icon: ClipboardCheck, pinned: true, primary: true, onSelect: () => setReviewing(r) }]} />,
    },
  ];

  const tile = (n: number) => <span className="text-2xl font-bold tabular-nums">{whole(n)}</span>;
  const exportQuery = new URLSearchParams({ ...(query === '' ? {} : { query }), ...(overdueOnly ? { overdueOnly: 'true' } : {}), ...(sort === 'newest' ? {} : { sort }) }).toString();

  return (
    <div className="w-full space-y-5">
      <PageHeader title="Waiting on me" actions={first.data.canExport ? <ExportLinks base="/api/admin/approvals/inbox/export" query={exportQuery} testId="inbox-download" /> : undefined} />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'waiting', title: 'Waiting for your decision', body: tile(counts.waiting), ...(counts.waiting > 0 ? { tone: 'warn' as const } : {}) },
          { key: 'overdue', title: 'Overdue', body: tile(counts.overdue), pressLabel: 'Show the overdue approvals', onPress: () => setOverdueOnly(true), ...(counts.overdue > 0 ? { tone: 'attention' as const } : {}) },
        ]}
      />

      <QuickViews views={VIEWS} active={overdueOnly ? 'overdue' : 'all'} onPick={(id) => setOverdueOnly(id === 'overdue')} />

      <FilterPanel
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Document kind or number"
        inUse={overdueOnly ? 1 : 0}
        onClear={() => {
          setSearch('');
          setOverdueOnly(false);
        }}
        main={<ChoicePicker label="Sort" source="approval-inbox-sorts" choice={sortChoice ?? { id: sort, label: MY_SORTS[sort] }} onChoice={pickSort} clearable={false} />}
      />

      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}

      <DataList
        label="Approvals waiting on you"
        rowTestId="inbox-row"
        rows={list.rows}
        rowKey={(r) => r.entryId}
        columns={columns}
        href={(r) => approvalDocumentHref(r.documentKind, r.documentId)}
        sort={sort}
        onSort={sortBy}
        loading={list.phase === 'loading'}
        empty={query === '' && !overdueOnly ? 'Nothing is waiting on you. New requests appear here as soon as someone sends you something to approve.' : 'No request matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
        rowTone={(r) => (r.overdue ? 'attention' : undefined)}
      />

      {reviewing === null ? null : (
        <Modal title={reviewing.documentTitle ?? reviewing.triggerLabel} onClose={() => setReviewing(null)} wide>
          <Review
            key={reviewing.entryId}
            item={reviewing}
            currency={currency}
            place={reviewAt < 0 ? null : { at: reviewAt + 1, of: list.rows.length, more: list.cursor !== null }}
            onPrevious={reviewAt > 0 ? () => step(-1) : undefined}
            onNext={reviewAt >= 0 && reviewAt < list.rows.length - 1 ? () => step(1) : undefined}
            onDone={done}
          />
        </Modal>
      )}
    </div>
  );
}

const TONE: Record<string, TimelineTone> = {
  'approvals.entry_approved': 'good',
  'approvals.approved': 'good',
  'approvals.released': 'good',
  'approvals.entry_rejected': 'bad',
  'approvals.canceled': 'bad',
  'approvals.superseded': 'bad',
};

function Review({
  item,
  currency,
  place,
  onPrevious,
  onNext,
  onDone,
}: {
  item: InboxItem;
  currency: string;
  place: { at: number; of: number; more: boolean } | null;
  onPrevious: (() => void) | undefined;
  onNext: (() => void) | undefined;
  onDone: () => void;
}) {
  const uid = useId();
  const feedback = useActionFeedback();
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [busy, setBusy] = useState(false);

  // Loaded once, when the review is opened.
  useEffect(() => {
    let live = true;
    void getRequestDetailAction(item.requestId).then((r) => {
      if (!live) return;
      if (r.ok) setDetail(r.data);
      else setLoadError(r.error);
    });
    return () => {
      live = false;
    };
  }, [item.requestId]);

  // J and K move through what is waiting. Nothing decides on a key: an approval is never one slip of a finger.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target !== null && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j') onNext?.();
      if (e.key === 'k') onPrevious?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onNext, onPrevious]);

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (mode === null) return;
    setBusy(true);
    const answer = await feedback(
      () => (mode === 'approve' ? approveEntryAction(item.entryId, comment) : rejectEntryAction(item.entryId, reason.code, orElse(comment, reason.text))),
      { success: (d) => ({ title: d.message }), failure: mode === 'approve' ? 'The approval did not go through' : 'The rejection did not go through' },
    );
    setBusy(false);
    if (answer.ok) onDone();
  };

  const loadHistory = async (after: string | null): Promise<ActivityPage<string>> => {
    const page = await requestHistoryAction(item.requestId, after);
    if (!page.ok) return { ok: false, error: page.error };
    const items: TimelineItem[] = page.data.items.map((t) => ({
      id: t.id,
      at: t.at,
      when: t.when,
      title: actionLabel(t.action),
      tone: TONE[t.action] ?? 'neutral',
      ...(has(t.actorName) ? { by: t.actorName } : {}),
      ...(has(t.reason) ? { detail: t.reason } : {}),
    }));
    return { ok: true, items, next: page.data.nextCursor };
  };

  const open = approvalDocumentHref(item.documentKind, item.documentId);
  // The amount is said once, in the line above; a fact that repeats it adds nothing.
  const facts = detail?.facts.filter((f) => f.label.trim().toLowerCase() !== 'amount') ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg">
          {has(item.requestedByName) ? <>Asked by <span className="font-semibold text-fg-strong">{item.requestedByName}</span> · </> : null}
          <When iso={item.waitingSince} />
          {item.amount === 0 || item.documentLines.some((l) => l.startsWith('Amount')) ? null : <> · <span className="font-mono font-semibold tabular-nums text-fg-strong">{money(item.amount, currency)}</span></>}
        </p>
        <span className="flex flex-wrap items-center gap-1.5">
          {item.overdue ? <Chip tone="red">Overdue</Chip> : null}
          {has(item.onBehalfOfName) ? <Chip tone="sky">Covering for {item.onBehalfOfName}</Chip> : null}
          {item.handedOver ? <Chip tone="amber">Handed over to you</Chip> : null}
          {place === null ? null : (
            <span className="flex items-center gap-1">
              <button type="button" className={buttonClass} onClick={onPrevious} disabled={onPrevious === undefined} aria-label="Previous request">
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <span className="min-w-14 text-center text-xs font-semibold text-fg-muted tabular-nums">
                {place.at} of {place.of}{place.more ? '+' : ''}
              </span>
              <button type="button" className={buttonClass} onClick={onNext} disabled={onNext === undefined} aria-label="Next request">
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </span>
          )}
        </span>
      </div>

      {mode === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryButtonClass} onClick={() => setMode('approve')}>
            Approve
          </button>
          <button type="button" className={buttonClass} onClick={() => setMode('reject')}>
            Reject…
          </button>
          {open === null ? null : (
            <Link href={open} className="ml-auto text-sm font-semibold text-indigo-600 hover:underline">
              Open the document
            </Link>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3 rounded-lg border border-line-strong p-3" aria-label={mode === 'approve' ? 'Approve this request' : 'Reject this request'}>
          {mode === 'reject' ? <ReasonField value={reason} onChange={setReason} source="approval-reasons" showComment={false} /> : null}
          <div>
            <label htmlFor={`${uid}-c`} className={labelClass}>
              {mode === 'reject' ? 'What should the requester change? (required)' : 'Comment (optional)'}
            </label>
            <textarea id={`${uid}-c`} value={comment} onChange={(e) => setComment(e.target.value)} rows={2} required={mode === 'reject'} className={fieldClass} />
          </div>
          <div className="flex flex-wrap gap-2">
            {mode === 'approve' ? (
              <button type="submit" className={primaryButtonClass} disabled={busy}>
                {busy ? 'Approving…' : 'Confirm approval'}
              </button>
            ) : (
              <button type="submit" className={dangerButtonClass} disabled={busy || reason.code === ''}>
                {busy ? 'Rejecting…' : 'Confirm rejection'}
              </button>
            )}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setMode(null)}>
              Back
            </button>
          </div>
        </form>
      )}

      {has(loadError) ? <Tell kind="error" title={loadError} /> : null}
      {detail === null && !has(loadError) ? <SkeletonForm fields={3} /> : null}

      <ApprovalLines requestId={item.requestId} currency={currency} />

      {detail === null ? null : (
        <>
          {facts.length > 0 ? (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3" aria-label="Why it needs approval">
              {facts.map((f) => (
                <div key={f.label} className="flex justify-between gap-3 border-b border-line py-1 text-sm">
                  <dt className="text-fg-muted">{f.label}</dt>
                  <dd className="text-right font-medium text-fg-strong">{f.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}

          <section aria-labelledby={`${uid}-steps`}>
            <h4 id={`${uid}-steps`} className="text-xs font-bold tracking-wide text-fg-muted uppercase">
              Who decides
            </h4>
            <ol className="mt-1 divide-y divide-line">
              {detail.steps.map((s) => (
                <li key={s.sequence} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
                  <span className="font-semibold text-fg-strong">{s.name}</span>
                  {s.entries.length === 0 ? (
                    <span className="text-fg-muted">after the step before</span>
                  ) : (
                    s.entries.map((e) => (
                      <span key={`${e.approverName}-${e.status}-${e.actedAt ?? ''}`} className="inline-flex items-center gap-1.5 text-fg">
                        {e.approverName}
                        {has(e.onBehalfOfName) ? ` (for ${e.onBehalfOfName})` : ''}
                        <StatusChip status={e.status} />
                        {has(e.comment) ? <span className="text-xs text-fg-muted">“{e.comment}”</span> : null}
                      </span>
                    ))
                  )}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}

      <ActivityDisclosure<string> title="Approval history" label="Approval history" empty="Nothing has happened to this request yet." load={loadHistory} />
    </div>
  );
}

/**
 * What the approver is deciding on: the document's own lines, largest value first, a page at a time. The count and the total come from the
 * server over every line, so a document of any size opens as fast as one of ten, and "Show more" reads the next page, never the whole.
 */
function ApprovalLines({ requestId, currency }: { requestId: string; currency: string }) {
  const feedback = useActionFeedback();
  const first = useServerRead(() => requestLinesAction(requestId), requestId);
  const [tail, setTail] = useState<{ rows: ApprovalLinesView['rows']; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  if (first.value === null) return <div aria-busy="true" aria-label="Loading the lines" className="h-24 animate-pulse rounded-xl bg-surface-sunken" />;
  if (!first.value.ok) return <Tell kind="error" title={first.value.error} actions={[{ label: 'Try again', onSelect: first.reload }]} />;
  const view = first.value.data;
  if (view === null) return null;
  const rows = [...view.rows, ...(tail?.rows ?? [])];
  const next = tail === null ? view.nextCursor : tail.next;
  const unit = view.currency === '' ? currency : view.currency;
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    const page = await feedback(() => requestLinesAction(requestId, next), { failure: 'The next lines could not be read', retryable: true });
    setBusy(false);
    if (page.ok && page.data !== null) {
      const got = page.data;
      setTail((now) => ({ rows: [...(now?.rows ?? []), ...got.rows], next: got.nextCursor }));
    }
  };
  return (
    <section aria-label="What you are approving" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-bold tracking-wide text-fg-muted uppercase">
          {view.count.toLocaleString('en')} {view.count === 1 ? 'line' : 'lines'}, largest first
        </h4>
        <p className="font-mono text-sm font-bold tabular-nums text-fg-strong">{money(Number(view.total), unit)}</p>
      </div>
      <DocumentLines
        label="Lines of the document"
        numbered={false}
        money={(n) => money(n, unit)}
        lines={rows.map((r) => ({ name: r.description, quantity: r.quantity, unit: r.unit, unitPrice: Number(r.unitPrice), total: Number(r.amount), testId: 'approval-line' }))}
      />
      {next === null ? null : (
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void more()}>
          {busy ? 'Loading…' : `Show more (${(view.count - rows.length).toLocaleString('en')} left)`}
        </button>
      )}
    </section>
  );
}

type Waiting = Extract<Awaited<ReturnType<typeof builtInPendingAction>>, { ok: true }>['data']['items'][number];

/**
 * Documents that wait for approval where no workflow has been set up. They are approved on their own screens, by someone other than the
 * person who wrote them, so each row opens the document. Setting up a workflow for the kind moves its documents into the list above.
 */
function WithoutWorkflow({ items }: { items: readonly Waiting[] }) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Waiting for approval, with no workflow">
      <div>
        <h2 className="text-sm font-bold text-fg-strong">Waiting for approval, with no workflow set up</h2>
        <p className="text-sm text-fg-muted">Approved on their own screen by someone other than the writer.</p>
      </div>
      <DataList
        label="Documents waiting for approval with no workflow"
        rows={items}
        rowKey={(r) => `${r.kind}:${r.id}`}
        href={(r) => r.href}
        empty=""
        columns={[
          { id: 'kind', header: 'Kind', width: 'w-[16%]', card: 'subtitle', cell: (r) => r.kindLabel },
          { id: 'title', header: 'What', card: 'title', cell: (r) => r.title },
          { id: 'amount', header: 'Amount', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.currency} {Number(r.amount).toLocaleString("en", { minimumFractionDigits: 2 })}</span> },
          { id: 'by', header: 'Written by', width: 'w-[16%]', cell: (r) => (r.mine ? 'You' : r.requestedByName) },
          { id: 'since', header: 'Waiting since', width: 'w-[14%]', cell: (r) => dayOf(r.since.slice(0, 10)) },
          { id: 'turn', header: 'Your turn', width: 'w-[14%]', card: 'status', cell: (r) => (r.mine ? <Chip tone="grey">Another person approves</Chip> : <Chip tone="amber">You can approve</Chip>) },
        ]}
      />
    </section>
  );
}
