'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { paymentListAction } from '@/server/domains/vendors/payment-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { VOUCHER_KIND, VOUCHER_STATUS } from '@/lib/vendor-payment';
import type { Choice } from '@/lib/payment-options';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Page = Extract<Awaited<ReturnType<typeof paymentListAction>>, { ok: true }>['data'];

export function PaymentListClient({ initialPromise }: { initialPromise: ReturnType<typeof paymentListAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

function ListView({ initial }: { initial: Page }) {
  const [rows, setRows] = useState(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [status, setStatus] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const load = async (s: Choice | null, before: Page['next'], append: boolean) => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(paymentListAction({ status: s?.id, before }));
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
      <PageHeader title="Payments to vendors" intro="Payment vouchers: prepared by one person, approved by another, and paid when the money has gone." actions={<><Link href="/admin/vendors/payables" className={buttonClass}>What we owe</Link><Link href="/admin/vendors/payments/runs" className={buttonClass}>Payment runs</Link><Link href="/admin/vendors/payments/new" className={primaryClass}>New payment</Link></>} />
      <Message notice={notice} />
      <div className={`${cardClass} max-w-xs`}><ChoicePicker label="Status" source="voucher-statuses" choice={status} onChoice={(c) => { setStatus(c); void load(c, null, false); }} placeholder="All" /></div>
      <DataList
        label="Payment vouchers"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/payments/${r.id}`}
        loading={busy}
        empty="No payment vouchers here."
        columns={[
          { id: 'number', header: 'Voucher', width: 'w-[16%]', card: 'title', cell: (r) => r.number ?? 'Not numbered yet' },
          { id: 'vendor', header: 'Vendor', card: 'subtitle', cell: (r) => r.vendorName },
          { id: 'kind', header: 'For', width: 'w-[16%]', cell: (r) => VOUCHER_KIND[r.kind] },
          { id: 'method', header: 'Paid by', width: 'w-[16%]', cell: (r) => r.methodName },
          { id: 'amount', header: 'Amount', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.amount} {r.currency}</span> },
          { id: 'status', header: 'Status', width: 'w-[14%]', card: 'status', cell: (r) => { const s = VOUCHER_STATUS[r.status]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
        ]}
        onMore={next === null ? undefined : () => void load(status, next, true)}
        moreBusy={busy}
      />
    </div>
  );
}
