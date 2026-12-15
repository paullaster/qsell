'use client';

import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { vendorRfqsAction } from '@/server/domains/vendors/rfq-portal-actions';
import { DataList } from '@/components/ui/data-list/DataList';
import { FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, type Notice } from '@/components/ui/screen-kit';
import { deadlineWords, isUrgent } from '@/lib/vendor-home';
import { RFQ_SORTS, RFQ_VIEWS } from '@/lib/vendor-lists';
import { VENDOR_STAGE } from '@/lib/rfq';
import { useWhen } from '@/components/business-time';

type Answer = Awaited<ReturnType<typeof vendorRfqsAction>>;
type Data = Extract<Answer, { ok: true }>['data'];
type Row = Data['rows'][number];

export function RfqsListClient({ initialPromise, now }: { initialPromise: Promise<Answer>; now: string }) {
  const res = use(initialPromise);
  return res.ok ? <ListView first={res.data} now={now} /> : <LoadFailed error={res.error} />;
}

const emptyWords = (search: string, all: number): string => {
  if (search !== '') return 'No request matches.';
  return all === 0 ? 'You have not been invited to any request yet. Being qualified for a category in Prequalification makes you eligible.' : 'Nothing here.';
};

/** What the vendor does next about a request, in a word for the button in the row. */
const actionFor = (r: Row): string => {
  if (r.stage === 'new' || r.stage === 'in_progress' || r.stage === 'revision_requested') return r.stage === 'new' ? 'Answer' : 'Continue';
  return 'Open';
};

/**
 * Every request the business was invited to: the ones to answer first, with how long is left in words (red inside two days), then what was
 * sent, won and closed. Newest first, closing soonest a tap away, a search, and a page at a time.
 */
function ListView({ first, now }: { first: Data; now: string }) {
  const when = useWhen();
  const [data, setData] = useState<Data>(first);
  const [view, setView] = useState('answer');
  const [sort, setSort] = useState('newest');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = async (next: { view: string; sort: string; search: string }, append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(vendorRfqsAction({ ...next, before: append ? data.next : null }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setData((d) => (append ? { ...res.data, rows: [...d.rows, ...res.data.rows] } : res.data));
  };
  const change = (patch: Partial<{ view: string; sort: string; search: string }>, wait = false) => {
    const next = { view, sort, search, ...patch };
    if (patch.view !== undefined) setView(patch.view);
    if (patch.sort !== undefined) setSort(patch.sort);
    if (patch.search !== undefined) setSearch(patch.search);
    if (timer.current !== null) clearTimeout(timer.current);
    if (wait) timer.current = setTimeout(() => void load(next, false), 300);
    else void load(next, false);
  };

  return (
    <div className="w-full space-y-4">
      <PageHeader title="Requests for quotation" actions={<Link href="/vendor" className={buttonClass}>Back</Link>} />
      <QuickViews views={RFQ_VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(data.counts[v.id])})` }))} active={view} onPick={(v) => change({ view: v })} />
      <FilterPanel search={search} onSearch={(v) => change({ search: v }, true)} searchPlaceholder="Request, its number or category" inUse={0} onClear={() => change({ search: '' })} />
      <QuickViews views={RFQ_SORTS.map((s) => ({ id: s.id, label: s.label }))} active={sort} onPick={(s) => change({ sort: s })} />
      <Message notice={notice} />
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Requests"
          rows={data.rows}
          rowKey={(r) => r.id}
          href={(r) => `/vendor/rfqs/${r.id}`}
          empty={emptyWords(search, data.counts.all)}
          onMore={data.next === null ? undefined : () => void load({ view, sort, search }, true)}
          moreBusy={busy}
          columns={[
            { id: 'title', header: 'Request', card: 'title', cell: (r) => <span><span className="font-semibold">{r.title}</span>{r.number === null ? null : <span className="block text-xs text-fg-muted">{r.number}</span>}</span> },
            { id: 'category', header: 'Category', width: 'w-[16%]', card: 'subtitle', cell: (r) => r.category },
            { id: 'closes', header: 'Closes', width: 'w-[20%]', card: 'detail', cell: (r) => <span><span className={isUrgent(r.deadline, now) && (r.stage === 'new' || r.stage === 'in_progress') ? 'font-semibold text-red-700' : ''}>{deadlineWords(r.deadline, now)}</span><span className="block text-xs text-fg-muted">{when(r.deadline)}</span></span> },
            { id: 'stage', header: 'Status', width: 'w-[16%]', card: 'status', cell: (r) => { const s = VENDOR_STAGE[r.stage]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
            { id: 'action', header: 'Next', width: 'w-[10%]', align: 'right', card: 'detail', cell: (r) => <span className="font-semibold text-indigo-600">{actionFor(r)}</span> },
          ]}
        />
      </div>
    </div>
  );
}
