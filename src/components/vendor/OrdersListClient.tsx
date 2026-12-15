'use client';

import Link from 'next/link';
import { use, useRef, useState } from 'react';
import { vendorOrdersAction } from '@/server/domains/vendors/po-portal-actions';
import { DataList } from '@/components/ui/data-list/DataList';
import { FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, money, type Notice } from '@/components/ui/screen-kit';
import { ORDER_VIEWS } from '@/lib/vendor-lists';
import { PO_STATUS } from '@/lib/purchase-order';
import { useDate } from '@/components/business-time';

type Answer = Awaited<ReturnType<typeof vendorOrdersAction>>;
type Data = Extract<Answer, { ok: true }>['data'];

export function OrdersListClient({ initialPromise }: { initialPromise: Promise<Answer> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView first={res.data} /> : <LoadFailed error={res.error} />;
}

const emptyWords = (search: string, all: number): string => {
  if (search !== '') return 'No order matches.';
  return all === 0 ? 'You have no purchase orders yet.' : 'Nothing here.';
};

/** The orders sent to the business: the ones to confirm first, with the number in each view beside its name; newest first. */
function ListView({ first }: { first: Data }) {
  const date = useDate();
  const [data, setData] = useState<Data>(first);
  const [view, setView] = useState('confirm');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = async (next: { view: string; search: string }, append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(vendorOrdersAction({ ...next, before: append ? data.next : null }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setData((d) => (append ? { ...res.data, rows: [...d.rows, ...res.data.rows] } : res.data));
  };
  const change = (patch: Partial<{ view: string; search: string }>, wait = false) => {
    const next = { view, search, ...patch };
    if (patch.view !== undefined) setView(patch.view);
    if (patch.search !== undefined) setSearch(patch.search);
    if (timer.current !== null) clearTimeout(timer.current);
    if (wait) timer.current = setTimeout(() => void load(next, false), 300);
    else void load(next, false);
  };

  return (
    <div className="w-full space-y-4">
      <PageHeader title="Purchase orders" actions={<Link href="/vendor" className={buttonClass}>Back</Link>} />
      <QuickViews views={ORDER_VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(data.counts[v.id])})` }))} active={view} onPick={(v) => change({ view: v })} />
      <FilterPanel search={search} onSearch={(v) => change({ search: v }, true)} searchPlaceholder="Order number" inUse={0} onClear={() => change({ search: '' })} />
      <Message notice={notice} />
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Orders"
          rows={data.rows}
          rowKey={(r) => r.id}
          href={(r) => `/vendor/orders/${r.id}`}
          empty={emptyWords(search, data.counts.all)}
          onMore={data.next === null ? undefined : () => void load({ view, search }, true)}
          moreBusy={busy}
          columns={[
            { id: 'number', header: 'Order', card: 'title', cell: (r) => r.number ?? '' },
            { id: 'total', header: 'Total', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => `${r.currency} ${money(r.total)}` },
            { id: 'expected', header: 'Expected', width: 'w-[14%]', card: 'detail', cell: (r) => (r.expectedDate === null ? null : date(r.expectedDate)) },
            { id: 'status', header: 'Status', width: 'w-[26%]', card: 'status', cell: (r) => { const s = PO_STATUS[r.status] ?? { label: r.status, tone: 'gray' as const }; return <span className="flex flex-wrap gap-1.5">{r.needsConfirmation ? <Chip tone="amber">Please confirm</Chip> : null}<Chip tone={s.tone}>{s.label}</Chip></span>; } },
          ]}
        />
      </div>
    </div>
  );
}
