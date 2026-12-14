'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import type { reviewQueueAction } from '@/server/domains/vendors/admin-actions';
import { Chip, LoadFailed, PageHeader } from '@/components/ui/screen-kit';
import { DataList } from '@/components/ui/data-list/DataList';
import { FigureTiles, FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { VENDOR_TYPES } from '@/lib/vendor-forms';
import { vendorCardHref } from '@/lib/vendor-back';
import { useWhen } from '@/components/business-time';

type Page = Extract<Awaited<ReturnType<typeof reviewQueueAction>>, { ok: true }>['data'];
type Row = Page['rows'][number];

const DAY = 86_400_000;
const VIEWS = [
  { id: 'all', label: 'Everyone waiting' },
  { id: 'waiting', label: 'Not picked up yet' },
  { id: 'review', label: 'Being reviewed' },
  { id: 'late', label: 'Waiting over 3 days' },
] as const;

export function ReviewQueueClient({ initialPromise }: { initialPromise: ReturnType<typeof reviewQueueAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ReviewQueueView page={res.data} /> : <LoadFailed error={res.error} />;
}

const state = (s: string) => {
  if (s === 'under_review') return { tone: 'sky' as const, text: 'Being reviewed' };
  return s === 'rejected' ? { tone: 'red' as const, text: 'Asked for a second look' } : { tone: 'amber' as const, text: 'Not picked up' };
};

/** Whole days since the profile was sent, as of when the queue was read. */
const waited = (r: Row, asOf: number): number | null => (r.submittedAt === null ? null : Math.max(0, Math.floor((asOf - Date.parse(r.submittedAt)) / DAY)));

function ReviewQueueView({ page }: { page: Page }) {
  const when = useWhen();
  const [view, setView] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState('newest');
  const asOf = Date.parse(page.asOf);
  const rows = page.rows;
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((r) => {
    const days = waited(r, asOf) ?? 0;
    if (view === 'waiting' && r.status === 'under_review') return false;
    if (view === 'review' && r.status !== 'under_review') return false;
    if (view === 'late' && days <= 3) return false;
    return needle === '' || `${r.legalName} ${r.tradingName} ${r.email} ${r.country}`.toLowerCase().includes(needle);
  });
  const ordered = [...shown].sort((a, b) => {
    const at = a.submittedAt ?? '';
    const bt = b.submittedAt ?? '';
    return order === 'longest' ? at.localeCompare(bt) : bt.localeCompare(at);
  });
  const oldest = rows.reduce<number | null>((m, r) => Math.max(m ?? 0, waited(r, asOf) ?? 0), null);
  const pickedUp = rows.filter((r) => r.status === 'under_review').length;

  return (
    <div className="w-full space-y-5">
      <PageHeader title="Vendor review queue" actions={<Link href="/admin/vendors" className="text-sm font-semibold text-indigo-600 hover:underline">All vendors</Link>} />
      <FigureTiles
        label="The queue in figures"
        tiles={[
          { key: 'all', title: 'Waiting for a decision', body: <span className="text-2xl font-bold">{rows.length}</span>, onPress: () => setView('all'), pressLabel: 'Show everyone waiting' },
          { key: 'new', title: 'Not picked up yet', body: <span className="text-2xl font-bold">{rows.length - pickedUp}</span>, onPress: () => setView('waiting'), pressLabel: 'Show those not picked up' },
          { key: 'review', title: 'Being reviewed', body: <span className="text-2xl font-bold">{pickedUp}</span>, onPress: () => setView('review'), pressLabel: 'Show those being reviewed' },
          { key: 'old', title: 'Longest wait', body: <span className="text-2xl font-bold">{oldest === null ? '' : `${String(oldest)} ${oldest === 1 ? 'day' : 'days'}`}</span>, tone: oldest !== null && oldest > 3 ? 'attention' : undefined, onPress: () => setView('late'), pressLabel: 'Show those waiting over 3 days' },
        ]}
      />
      <QuickViews views={VIEWS} active={view} onPick={setView} />
      <QuickViews views={[{ id: 'newest', label: 'Newest first' }, { id: 'longest', label: 'Longest waiting' }]} active={order} onPick={setOrder} />
      <FilterPanel search={search} onSearch={setSearch} searchPlaceholder="Name, email or country" inUse={0} onClear={() => { setSearch(''); setView('all'); }} />
      <DataList
        label="Applications waiting"
        rows={ordered}
        rowKey={(r) => r.id}
        href={(r) => vendorCardHref(r.id, 'review')}
        empty={rows.length === 0 ? 'Nothing is waiting. New applications appear here when a vendor sends its profile.' : 'No application matches.'}
        columns={[
          { id: 'name', header: 'Vendor', card: 'title', cell: (r) => (r.tradingName === '' || r.tradingName === r.legalName ? r.legalName : `${r.legalName} (${r.tradingName})`) },
          { id: 'type', header: 'Kind', width: 'w-[10%]', card: 'subtitle', cell: (r) => VENDOR_TYPES.find((t) => t.id === r.vendorType)?.label ?? r.vendorType },
          { id: 'country', header: 'Country', width: 'w-[10%]', card: 'detail', cell: (r) => r.country },
          { id: 'email', header: 'Email', width: 'w-[18%]', card: 'detail', cell: (r) => r.email },
          { id: 'docs', header: 'Documents checked', width: 'w-[12%]', align: 'right', card: 'detail', cell: (r) => (r.documents === 0 ? null : `${String(r.verified)} of ${String(r.documents)}`) },
          { id: 'sent', header: 'Sent', width: 'w-[13%]', card: 'detail', cell: (r) => (r.submittedAt === null ? null : when(r.submittedAt)) },
          { id: 'wait', header: 'Waiting', width: 'w-[8%]', align: 'right', card: 'end', cell: (r) => { const d = waited(r, asOf); return d === null ? null : `${String(d)} ${d === 1 ? 'day' : 'days'}`; } },
          { id: 'status', header: 'Status', width: 'w-[12%]', card: 'status', cell: (r) => { const s = state(r.status); return <Chip tone={s.tone}>{s.text}</Chip>; } },
        ]}
      />
    </div>
  );
}
