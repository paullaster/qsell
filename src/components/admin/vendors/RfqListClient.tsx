'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { rfqListAction } from '@/server/domains/vendors/rfq-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { DataList } from '@/components/ui/data-list/DataList';
import { RFQ_STATUS } from '@/lib/rfq';
import type { Choice } from '@/lib/payment-options';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import { useWhen } from '@/components/business-time';

type Page = Extract<Awaited<ReturnType<typeof rfqListAction>>, { ok: true }>['data'];
type Row = Page['rows'][number];

export function RfqListClient({ initialPromise }: { initialPromise: ReturnType<typeof rfqListAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

function ListView({ initial }: { initial: Page }) {
  const when = useWhen();
  const [rows, setRows] = useState<Row[]>(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [status, setStatus] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const load = async (s: Choice | null, before: Page['next'], append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(rfqListAction({ status: s?.id, before }));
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
      <PageHeader title="Requests for quotation" intro="One request sent to several qualified vendors, answered in confidence, compared, then awarded." actions={initial.can.create ? <Link href="/admin/vendors/rfqs/new" className={primaryClass}>New request</Link> : null} />
      <div className={`${cardClass} max-w-xs`}>
        <ChoicePicker label="Status" source="rfq-statuses" choice={status} onChoice={(c) => { setStatus(c); void load(c, null, false); }} placeholder="All" />
      </div>
      <Message notice={notice} />
      <DataList
        label="Requests for quotation"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/rfqs/${r.id}`}
        loading={busy}
        empty={status === null ? 'No requests yet.' : 'No request has that status.'}
        columns={[
          { id: 'number', header: 'Request', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? 'Draft' },
          { id: 'title', header: 'For', card: 'subtitle', cell: (r) => (<><span className="block font-semibold text-fg-strong">{r.title}</span><span className="block text-xs font-normal text-fg-muted">{r.categoryName}</span></>) },
          { id: 'invited', header: 'Invited', width: 'w-[10%]', align: 'right', cell: (r) => <span className="tabular-nums">{r.invited}</span> },
          { id: 'due', header: 'Quotes due', width: 'w-[20%]', cell: (r) => when(r.deadline) },
          { id: 'status', header: 'Status', width: 'w-[18%]', card: 'status', cell: (r) => { const s = RFQ_STATUS[r.status] ?? { label: r.status, tone: 'gray' as const }; return <Chip tone={s.tone}>{s.label}</Chip>; } },
        ]}
        onMore={next === null ? undefined : () => void load(status, next, true)}
        moreBusy={busy}
      />
    </div>
  );
}
