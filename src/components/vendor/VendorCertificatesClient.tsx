'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { vendorCertificatesAction } from '@/server/domains/vendors/payment-portal-actions';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, money, type Notice } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type Page = Extract<Awaited<ReturnType<typeof vendorCertificatesAction>>, { ok: true }>['data'];

export function VendorCertificatesClient({ initialPromise }: { initialPromise: ReturnType<typeof vendorCertificatesAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

/** The withholding tax certificates, newest first: the proof of tax withheld from a payment, for the business's own return. */
function ListView({ initial }: { initial: Page }) {
  const date = useDate();
  const [rows, setRows] = useState(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    const res = await attempt(vendorCertificatesAction(next));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setRows((r) => [...r, ...res.data.rows]);
    setNext(res.data.next);
  };
  return (
    <div className="w-full space-y-4">
      <PageHeader title="Withholding tax certificates" actions={<Link href="/vendor/payments" className={buttonClass}>Payments</Link>} />
      <Message notice={notice} />
      <DataList
        label="Certificates"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/vendor/certificates/${r.id}`}
        empty="No tax has been withheld from a payment to you yet."
        onMore={next === null ? undefined : () => void more()}
        moreBusy={busy}
        columns={[
          { id: 'number', header: 'Certificate', card: 'title', cell: (r) => r.number },
          { id: 'paid', header: 'Payment made', width: 'w-[20%]', card: 'subtitle', cell: (r) => (r.paidOn === '' ? null : date(r.paidOn)) },
          { id: 'amount', header: 'Tax withheld', width: 'w-[20%]', align: 'right', card: 'end', cell: (r) => `${r.currency} ${money(r.amount)}` },
          { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (r) => <Chip tone={r.status === 'issued' ? 'green' : 'gray'}>{r.status === 'issued' ? 'Issued' : 'Cancelled'}</Chip> },
        ]}
      />
    </div>
  );
}
