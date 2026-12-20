'use client';

import { use, useRef, useState } from 'react';
import { vendorOrdersAction } from '@/server/domains/vendors/po-portal-actions';
import { DataList } from '@/components/ui/data-list/DataList';
import { FilterPanel, QuickViews } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, PageHeader, attempt, money, type Notice } from '@/components/ui/screen-kit';
import { ORDER_VIEWS, VENDOR_ORDER_STATUS } from '@/lib/vendor-lists';
import { PO_STATUS } from '@/lib/purchase-order';
import { useDate } from '@/components/business-time';
import { dayOf } from '@/lib/business-time-format';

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

  const hasExpected = data.rows.some((r) => r.expectedDate !== null);

  return (
    <div className="w-full space-y-4">
      <PageHeader title="Purchase orders" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <QuickViews views={ORDER_VIEWS.map((v) => ({ id: v.id, label: `${v.label} (${String(data.counts[v.id])})` }))} active={view} onPick={(v) => change({ view: v })} />
        <FilterPanel compact search={search} onSearch={(v) => change({ search: v }, true)} searchPlaceholder="Find an order number" inUse={0} onClear={() => change({ search: '' })} />
      </div>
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
            { id: 'sent', header: 'Sent', width: 'w-[16%]', card: 'subtitle', cell: (r) => date(r.sentAt) },
            ...(hasExpected ? [{ id: 'expected', header: 'Expected', width: 'w-[16%]', card: 'detail' as const, cell: (r: Data['rows'][number]) => (r.expectedDate === null ? null : dayOf(r.expectedDate)) }] : []),
            { id: 'total', header: 'Total', width: 'w-[18%]', align: 'right', card: 'end', cell: (r) => `${r.currency} ${money(r.total)}` },
            { id: 'status', header: 'Status', width: 'w-[20%]', card: 'status', cell: (r) => { const s = PO_STATUS[r.status] ?? { label: r.status, tone: 'gray' as const }; return <Chip tone={r.needsConfirmation ? 'amber' : s.tone}>{VENDOR_ORDER_STATUS[r.status] ?? s.label}</Chip>; } },
          ]}
        />
      </div>
    </div>
  );
}
