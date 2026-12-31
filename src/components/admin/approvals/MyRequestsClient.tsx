'use client';

import { use, useEffect, useState } from 'react';
import { RotateCcw, Undo2 } from 'lucide-react';
import { Tell } from '@/components/feedback/Tell';
import { useActionFeedback } from '@/components/feedback/useActionFeedback';
import { useCompanyCurrency } from '@/components/company-currency';
import {
  myRequestsPageAction,
  myRequestsTotalsAction,
  recallRequestAction,
  reopenRequestAction,
  type MyRequest,
} from '@/server/kernel/approvals/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Modal } from '@/components/ui/Modal';
import { DataList, type Column } from '@/components/ui/data-list/DataList';
import { RowActions } from '@/components/ui/data-list/RowActions';
import { ExportLinks, FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { LoadFailed, PageHeader, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { approvalDocumentHref } from '@/lib/approval-documents';
import { EMPTY_MY_FILTER, MY_SORTS, isMySort, myFilterQuery, myNarrowedBy, type MyFilter } from '@/lib/my-requests';
import type { Choice } from '@/lib/payment-options';
import { StatusChip, When, money } from './shared';

type FirstPage = Extract<Awaited<ReturnType<typeof myRequestsPageAction>>, { ok: true }>;
type Totals = Extract<Awaited<ReturnType<typeof myRequestsTotalsAction>>, { ok: true }>['data'];

const VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Waiting' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'approved', label: 'Approved' },
] as const;

const whole = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 0 });

export function MyRequestsClient({ firstPage }: { firstPage: ReturnType<typeof myRequestsPageAction> }) {
  const first = use(firstPage);
  return first.ok ? <MyRequests first={first} /> : <LoadFailed error={first.error} />;
}

function MyRequests({ first }: { first: FirstPage }) {
  const currency = useCompanyCurrency() ?? '';
  const feedback = useActionFeedback();
  const [filter, setFilter] = useState<MyFilter>(EMPTY_MY_FILTER);
  const [sortChoice, setSortChoice] = useState<Choice | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [totalsFailed, setTotalsFailed] = useState(false);
  const [reopening, setReopening] = useState<MyRequest | null>(null);
  const query = useDebouncedValue(filter.query.trim());
  const patch = (p: Partial<MyFilter>) => setFilter((f) => ({ ...f, ...p }));

  const list = usePagedList<MyRequest, MyFilter>({
    load: (f, cursor) => myRequestsPageAction({ ...f, cursor }),
    filters: { ...filter, query },
    initialPage: first,
  });

  useEffect(() => {
    let live = true;
    void myRequestsTotalsAction({ query }).then((r) => {
      if (!live) return;
      setTotalsFailed(!r.ok);
      if (r.ok) setTotals(r.data);
    });
    return () => {
      live = false;
    };
  }, [query]);

  const refresh = () => {
    list.reload();
    void myRequestsTotalsAction({ query }).then((r) => {
      if (r.ok) setTotals(r.data);
    });
  };

  const recall = (r: MyRequest) =>
    feedback(() => recallRequestAction(r.submissionId), { success: 'Recalled. The document is a draft again.', failure: 'The request could not be recalled' }).then((a) => {
      if (a.ok) refresh();
    });

  const narrowed = myNarrowedBy(filter);
  const clear = () => {
    setFilter({ ...EMPTY_MY_FILTER, sort: filter.sort });
  };
  const pickSort = (c: Choice | null) => {
    setSortChoice(c);
    patch({ sort: c !== null && isMySort(c.id) ? c.id : 'newest' });
  };
  const sortBy = (key: string) => pickSort(isMySort(key) ? { id: key, label: MY_SORTS[key] } : null);

  const columns: Column<MyRequest>[] = [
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
    {
      id: 'sent',
      header: 'Sent',
      width: 'w-[14%]',
      card: 'subtitle',
      sort: { asc: 'oldest', desc: 'newest' },
      cell: (r) => <When iso={r.createdAt} />,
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
      id: 'status',
      header: 'Status',
      width: 'w-[20%]',
      card: 'status',
      cell: (r) => (
        <>
          <StatusChip status={r.status} />
          {r.status === 'pending' && r.waitingOn.length > 0 ? <span className="mt-1 block text-xs font-normal text-fg-muted">Waiting on {r.waitingOn.join(', ')}</span> : null}
        </>
      ),
    },
    {
      id: 'steps',
      header: 'Steps',
      width: 'w-[10%]',
      card: 'end',
      cell: (r) =>
        r.canRecall || r.status === 'rejected' ? (
          <RowActions
            subject={r.documentTitle ?? r.triggerLabel}
            actions={[
              ...(r.canRecall ? [{ id: 'recall', label: 'Recall', icon: Undo2, pinned: true, onSelect: () => void recall(r) }] : []),
              ...(r.status === 'rejected' ? [{ id: 'reopen', label: 'Reopen to change', icon: RotateCcw, pinned: true, primary: true, onSelect: () => setReopening(r) }] : []),
            ]}
          />
        ) : null,
    },
  ];

  const tile = (n: number | undefined) => <span className="text-2xl font-bold tabular-nums">{n === undefined ? '' : whole(n)}</span>;

  return (
    <div className="w-full space-y-5">
      <PageHeader title="My requests" actions={first.data.canExport ? <ExportLinks base="/api/admin/approvals/requests/export" query={myFilterQuery({ ...filter, query })} testId="my-requests-download" /> : undefined} />

      <FigureTiles
        label="Figures for this list"
        tiles={[
          { key: 'all', title: 'Documents', body: tile(totals?.all) },
          { key: 'pending', title: 'Waiting for approval', body: tile(totals?.pending), ...((totals?.pending ?? 0) > 0 ? { tone: 'warn' as const } : {}) },
          { key: 'rejected', title: 'Rejected', body: tile(totals?.rejected), ...((totals?.rejected ?? 0) > 0 ? { tone: 'attention' as const } : {}) },
          { key: 'approved', title: 'Approved', body: tile(totals?.approved) },
        ]}
      />
      {totalsFailed ? <Tell kind="error" title="The figures above could not be worked out. The list below is not affected." /> : null}

      <QuickViews
        views={VIEWS}
        active={filter.status === '' ? 'all' : filter.status}
        onPick={(id) => patch({ status: id === 'pending' || id === 'rejected' || id === 'approved' ? id : '' })}
      />

      <FilterPanel
        search={filter.query}
        onSearch={(q) => patch({ query: q })}
        searchPlaceholder="Document kind or number"
        inUse={narrowed}
        onClear={clear}
        main={
          <ChoicePicker
            label="Sort"
            source="my-request-sorts"
            choice={sortChoice ?? { id: filter.sort, label: MY_SORTS[filter.sort] }}
            onChoice={pickSort}
            clearable={false}
          />
        }
      />

      {list.phase === 'error' ? <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} /> : null}

      <DataList
        label="My requests"
        rowTestId="my-request-row"
        rows={list.rows}
        rowKey={(r) => r.requestId}
        columns={columns}
        href={(r) => approvalDocumentHref(r.documentKind, r.documentId)}
        sort={filter.sort}
        onSort={sortBy}
        loading={list.phase === 'loading'}
        empty={narrowed === 0 && query === '' ? 'Documents that need approval appear here after you send them.' : 'No request matches that.'}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
      />

      {reopening === null ? null : (
        <ReopenDialog
          request={reopening}
          onClose={() => setReopening(null)}
          onDone={() => {
            setReopening(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ReopenDialog({ request: r, onClose, onDone }: { request: MyRequest; onClose: () => void; onDone: () => void }) {
  const feedback = useActionFeedback();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    const a = await feedback(() => reopenRequestAction(r.documentKind, r.documentId, reason), {
      success: 'Reopened. You can change the document and send it again.',
      failure: 'The document could not be reopened',
    });
    setBusy(false);
    if (a.ok) onDone();
  };
  return (
    <Modal title={`Reopen ${r.documentTitle ?? r.triggerLabel}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label htmlFor="reopen-reason" className="mb-1 block text-xs font-semibold text-fg">
            What will you change?
          </label>
          <textarea id="reopen-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required className={fieldClass} />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass} disabled={busy || reason.trim() === ''}>
            {busy ? 'Reopening…' : 'Reopen document'}
          </button>
          <button type="button" className={buttonClass} disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
