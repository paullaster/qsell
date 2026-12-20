'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { pettyVouchersAction } from '@/server/domains/petty-cash/actions';
import { PETTY_STATUS } from '@/lib/petty-cash';
import { DataList } from '@/components/ui/data-list/DataList';
import { QuickViews } from '@/components/ui/data-list/ListParts';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, money, type Notice } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type Answer = Awaited<ReturnType<typeof pettyVouchersAction>>;
type Data = Extract<Answer, { ok: true }>['data'];

const VIEWS: readonly { id: string; label: string; status: string }[] = [
  { id: 'approve', label: 'To approve', status: 'pending_approval' },
  { id: 'pay', label: 'To pay', status: 'approved' },
  { id: 'paid', label: 'Paid', status: 'paid' },
  { id: 'all', label: 'All', status: '' },
];

export function PettyVouchersClient({ initialPromise }: { initialPromise: Promise<Answer> }) {
  const res = use(initialPromise);
  return res.ok ? <Register first={res.data} /> : <LoadFailed error={res.error} />;
}

/** Every petty cash cash-out, newest first, in the views a person works from. */
function Register({ first }: { first: Data }) {
  const date = useDate();
  const [data, setData] = useState<Data>(first);
  const [view, setView] = useState('all');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const pick = async (id: string) => {
    setView(id);
    setBusy(true);
    setNotice(null);
    const res = await attempt(pettyVouchersAction({ status: VIEWS.find((v) => v.id === id)?.status ?? '' }));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else setData(res.data);
  };
  return (
    <div className="w-full space-y-4">
      <PageHeader title="Cash-outs" actions={data.can.create ? <Link href="/admin/petty-cash" className={buttonClass}>Choose a float to write one</Link> : null} />
      <QuickViews views={VIEWS.map((v) => ({ id: v.id, label: v.label }))} active={view} onPick={(id) => void pick(id)} />
      <Message notice={notice} />
      <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataList
          label="Petty cash vouchers"
          rows={data.rows}
          rowKey={(r) => r.id}
          href={(r) => `/admin/petty-cash/vouchers/${r.id}`}
          empty={view === 'all' ? 'No petty cash voucher has been written yet.' : 'Nothing here.'}
          columns={[
            { id: 'number', header: 'Voucher', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? 'Draft' },
            { id: 'payee', header: 'Paid to', card: 'subtitle', cell: (r) => r.payeeName },
            { id: 'float', header: 'Float', width: 'w-[16%]', cell: (r) => r.floatName },
            { id: 'what', header: 'For', width: 'w-[22%]', cell: (r) => r.description },
            { id: 'on', header: 'Written', width: 'w-[12%]', cell: (r) => date(r.createdAt) },
            { id: 'amount', header: 'Amount', width: 'w-[12%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{money(r.amount)}</span> },
            { id: 'status', header: 'Status', width: 'w-[14%]', card: 'status', cell: (r) => { const s = PETTY_STATUS[r.status]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
          ]}
        />
      </div>
    </div>
  );
}
