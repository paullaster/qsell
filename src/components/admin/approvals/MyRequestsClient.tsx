'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useCompanyCurrency } from '@/components/company-currency';
import { use, useId, useState } from 'react';
import {
  myRequestsPageAction,
  recallRequestAction,
  reopenRequestAction,
  type MyRequest,
} from '@/server/kernel/approvals/actions';
import { usePagedList } from '@/components/ui/usePagedList';
import { attempt, LoadFailed } from '@/components/ui/screen-kit';
import {
  EmptyState,
  Notice,
  PageHeader,
  StatusChip,
  When,
  buttonClass,
  cardClass,
  fieldClass,
  labelClass,
  money,
  primaryButtonClass,
  type Message,
} from './shared';

const FILTERS = [
  ['all', 'All'],
  ['pending', 'Waiting'],
  ['rejected', 'Rejected'],
  ['approved', 'Approved'],
] as const;

type FirstPage = Extract<Awaited<ReturnType<typeof myRequestsPageAction>>, { ok: true }>;

export function MyRequestsClient({ firstPage }: { firstPage: ReturnType<typeof myRequestsPageAction> }) {
  const first = use(firstPage);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <MyRequests first={first} />;
}

function MyRequests({ first }: { first: FirstPage }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [message, setMessage] = useState<Message>(null);

  const list = usePagedList<MyRequest, { status: string }>({
    load: (filters, cursor) => myRequestsPageAction({ status: filters.status, cursor }),
    filters: { status: filter },
    initialPage: first,
  });

  return (
    <div className="w-full space-y-5">
      <PageHeader title="My requests">
        Everything you have sent for approval. A rejected document must be reopened before it can be
        changed and sent again; it then starts a fresh request.
      </PageHeader>

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`${buttonClass} ${filter === key ? 'border-indigo-500 bg-indigo-500/10' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>

      <Notice message={message} />

      {list.phase === 'error' ? (
        <Tell kind="error" title={list.error} actions={[{ label: 'Try again', onSelect: list.retry }]} />
      ) : null}
      {list.phase === 'loading' ? (
        <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">
          Loading…
        </LiveRegion>
      ) : null}
      {list.phase === 'idle' && list.rows.length === 0 ? (
        <EmptyState title="No requests here">Documents that need approval appear here after you submit them.</EmptyState>
      ) : null}
      {list.rows.length > 0 ? (
        <ul className="space-y-3" aria-label="Your requests">
          {list.rows.map((r) => (
            <li key={r.requestId}>
              <RequestCard
                request={r}
                onDone={(text) => {
                  setMessage({ kind: 'ok', text });
                  list.reload();
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {list.cursor === null ? null : (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Show more requests'}
        </button>
      )}
    </div>
  );
}

function RequestCard({
  request: r,
  onDone,
}: {
  request: MyRequest;
  onDone: (text: string) => void;
}) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const uid = useId();
  const [action, setAction] = useState<'reopen' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>(null);

  const submit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await attempt(reopenRequestAction(r.documentKind, r.documentId, reason));
    setBusy(false);
    if (!res.ok) { setError({ kind: 'error', text: res.error }); return; }
    setAction(null);
    onDone('Reopened. You can change the document and send it again.');
  };
  const recall = async () => {
    setBusy(true);
    setError(null);
    const res = await attempt(recallRequestAction(r.submissionId));
    setBusy(false);
    if (!res.ok) { setError({ kind: 'error', text: res.error }); return; }
    onDone('Recalled. The document is a draft again.');
  };

  return (
    <article className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-fg-strong">{r.documentTitle ?? r.triggerLabel}</h3>
          {r.documentLines.length === 0 ? null : <p className="mt-0.5 text-sm text-fg">{r.documentLines.join(' · ')}</p>}
          <p className="mt-2 text-sm text-fg-muted">
            {r.amount === 0 || r.documentLines.some((l) => l.startsWith('Amount')) ? '' : `${money(r.amount, companyCurrency)} · `}sent <When iso={r.createdAt} />
            {r.attempt > 1 ? ` · attempt ${r.attempt}` : ''}
          </p>
          {r.status === 'pending' && r.waitingOn.length > 0 ? (
            <p className="mt-1 text-sm text-fg-muted">Waiting on {r.waitingOn.join(', ')}</p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusChip status={r.status} />
          {r.canRecall ? (
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void recall()}>
              {busy ? 'Recalling…' : 'Recall'}
            </button>
          ) : null}
          {r.status === 'rejected' ? (
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => setAction('reopen')}
            >
              Reopen…
            </button>
          ) : null}
        </div>
      </div>
      {action === null ? <Notice message={error} /> : null}
      {action === null ? null : (
        <form onSubmit={submit} className="mt-4 space-y-3 border-t border-line pt-4">
          <div>
            <label htmlFor={`${uid}-r`} className={labelClass}>
              What will you change?
            </label>
            <textarea
              id={`${uid}-r`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              required
              className={fieldClass}
            />
          </div>
          <Notice message={error} />
          <div className="flex gap-2">
            <button
              type="submit"
              className={primaryButtonClass}
              disabled={busy || reason.trim() === ''}
            >
              Reopen document
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => setAction(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
