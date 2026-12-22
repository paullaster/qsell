'use client';

import Link from 'next/link';
import { use, useId, useState } from 'react';
import { workflowsPageAction, type WorkflowSummary } from '@/server/kernel/approvals/actions';
import { MODULE_LABELS } from '@/server/kernel/approvals/domain/triggers';
import { usePagedList } from '@/components/ui/usePagedList';
import { LoadFailed } from '@/components/ui/screen-kit';
import { Chip, EmptyState, PageHeader, StatusChip, buttonClass, cardClass, fieldClass, primaryButtonClass } from './shared';

type FirstPage = Extract<Awaited<ReturnType<typeof workflowsPageAction>>, { ok: true }>;

export function WorkflowListClient({ firstPage }: { firstPage: ReturnType<typeof workflowsPageAction> }) {
  const first = use(firstPage);
  return first.ok ? <Workflows first={first} /> : <LoadFailed error={first.error} />;
}

function Workflows({ first }: { first: FirstPage }) {
  const uid = useId();
  const [query, setQuery] = useState('');

  const list = usePagedList<WorkflowSummary, { query: string }>({
    load: (filters, cursor) => workflowsPageAction({ query: filters.query, cursor }),
    filters: { query: query.trim() },
    initialPage: first,
  });

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Approval workflows"
        actions={
          <>
            <Link href="/admin/settings/approvals/approvers" className={buttonClass}>
              Approvers
            </Link>
            <Link href="/admin/settings/approvals/switches" className={buttonClass}>
              Switches
            </Link>
            <Link href="/admin/settings/approvals/workflows/new" className={primaryButtonClass}>
              New workflow
            </Link>
          </>
        }
      >
        A workflow says when a document needs approval and who approves it, step by step. When several workflows match one document, all of them apply.
      </PageHeader>

      <div className="max-w-sm">
        <label htmlFor={`${uid}-search`} className="sr-only">
          Search workflows
        </label>
        <input id={`${uid}-search`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or code" className={fieldClass} autoComplete="off" />
      </div>
      {list.phase === 'error' ? (
        <p role="alert" className="text-sm text-red-700">
          {list.error}{' '}
          <button type="button" className={buttonClass} onClick={list.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {list.phase === 'loading' ? (
        <p role="status" className="text-sm text-fg-muted">
          Loading…
        </p>
      ) : null}
      {list.phase === 'idle' && list.rows.length === 0 ? (
        <EmptyState title={query.trim() === '' ? 'No approval workflows yet' : `No workflow matches “${query.trim()}”`}>
          {query.trim() === '' ? 'Until you publish one, every document goes ahead without approval. Create a workflow to require approval for large discounts, big orders, credit notes and more.' : undefined}
        </EmptyState>
      ) : null}
      <ul className="space-y-2" aria-label="Workflows">
        {list.rows.map((w) => (
          <li key={w.id}>
            <Link href={`/admin/settings/approvals/workflows/${w.id}`} className={`${cardClass} flex flex-wrap items-center justify-between gap-3 hover:border-indigo-500`}>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-fg-strong">{w.name}</span>
                <span className="block text-xs text-fg-muted">
                  <span className="font-mono">{w.code}</span> · {MODULE_LABELS[w.module] ?? w.module} · {w.triggerLabel} · {w.branchLabel ?? 'All branches'} · {w.stepCount} step{w.stepCount === 1 ? '' : 's'}
                  {w.version === null || w.version === 0 ? '' : ` · version ${String(w.version)}`}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {w.hasUnpublishedChanges ? <Chip tone="amber">Unpublished changes</Chip> : null}
                <StatusChip status={w.status} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {list.cursor === null ? null : (
        <button type="button" className={buttonClass} onClick={list.loadMore} disabled={list.phase === 'more'}>
          {list.phase === 'more' ? 'Loading…' : 'Show more workflows'}
        </button>
      )}
    </div>
  );
}
