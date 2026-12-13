'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { rgnListAction } from '@/server/domains/vendors/rgn-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { RGN_STATUS } from '@/lib/rgn';
import type { Choice } from '@/lib/payment-options';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, type Notice } from '@/components/ui/screen-kit';

type Page = Extract<Awaited<ReturnType<typeof rgnListAction>>, { ok: true }>['data'];
type Row = Page['rows'][number];

export function RgnListClient({ initialPromise }: { initialPromise: ReturnType<typeof rgnListAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

function ListView({ initial }: { initial: Page }) {
  const [rows, setRows] = useState<Row[]>(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [status, setStatus] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const load = async (s: Choice | null, before: Page['next'], append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(rgnListAction({ status: s?.id, before }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setRows((r) => (append ? [...r, ...res.data.rows] : res.data.rows));
    setNext(res.data.next);
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Received goods" intro="What arrived against purchase orders. Start a note from the order, with the vendor’s delivery note in hand." actions={<Link href="/admin/vendors/receipts/not-invoiced" className="text-sm font-semibold text-indigo-600 hover:underline">Received, not yet invoiced</Link>} />
      <div className={`${cardClass} max-w-xs`}><ChoicePicker label="Status" source="rgn-statuses" choice={status} onChoice={(c) => { setStatus(c); void load(c, null, false); }} placeholder="All" /></div>
      <Message notice={notice} />
      <DataList
        label="Received goods notes"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/receipts/${r.id}`}
        empty="Nothing received yet."
        columns={[
          { id: 'number', header: 'Note', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? 'Draft' },
          { id: 'vendor', header: 'Vendor', card: 'subtitle', cell: (r) => r.vendorName },
          { id: 'po', header: 'Order', width: 'w-[14%]', cell: (r) => r.poNumber },
          { id: 'dn', header: 'Delivery note', width: 'w-[16%]', cell: (r) => r.deliveryNoteNo },
          { id: 'date', header: 'Received', width: 'w-[12%]', cell: (r) => r.receivedDate },
          { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (r) => { const s = RGN_STATUS[r.status] ?? { label: r.status, tone: 'gray' as const }; return <Chip tone={s.tone}>{s.label}</Chip>; } },
        ]}
        onMore={next === null ? undefined : () => void load(status, next, true)}
        moreBusy={busy}
        loading={busy}
      />
    </div>
  );
}
