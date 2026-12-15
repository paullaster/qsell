'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { vendorPaymentsAction } from '@/server/domains/vendors/payment-portal-actions';
import { DataList } from '@/components/ui/data-list/DataList';
import { LoadFailed, Message, PageHeader, attempt, buttonClass, money, type Notice } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';

type Page = Extract<Awaited<ReturnType<typeof vendorPaymentsAction>>, { ok: true }>['data'];

export function PaymentsListClient({ initialPromise }: { initialPromise: ReturnType<typeof vendorPaymentsAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

type Row = Page['rows'][number];

/** The invoices a payment settled, or a word for an advance that settled none. */
const invoicesPaid = (r: Row): string | null => {
  if (r.invoices.length > 0) return r.invoices.map((i) => `${i.vendorInvoiceNo} (${money(i.amount)})`).join(', ');
  return r.kind === 'advance' ? 'An advance payment' : null;
};

/** What has been paid to the business, newest first. Each payment is its own remittance advice: what it settled, less any discount and tax withheld. */
function ListView({ initial }: { initial: Page }) {
  const date = useDate();
  const [rows, setRows] = useState(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    const res = await attempt(vendorPaymentsAction(next));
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
      <PageHeader title="Payments" actions={<><Link href="/vendor" className={buttonClass}>Back</Link><Link href="/vendor/certificates" className={buttonClass}>Tax certificates</Link></>} />
      <Message notice={notice} />
      <DataList
        label="Payments"
        rows={rows}
        rowKey={(r) => r.id}
        empty="We have not paid you yet through the portal."
        onMore={next === null ? undefined : () => void more()}
        moreBusy={busy}
        columns={[
          { id: 'number', header: 'Payment', card: 'title', cell: (r) => <span><span className="font-semibold">{r.number}</span>{r.reference === '' ? null : <span className="block text-xs text-fg-muted">Reference {r.reference}</span>}</span> },
          { id: 'paid', header: 'Paid on', width: 'w-[13%]', card: 'subtitle', cell: (r) => (r.paidOn === '' ? null : date(r.paidOn)) },
          { id: 'invoices', header: 'For invoices', width: 'w-[22%]', card: 'detail', cell: invoicesPaid },
          { id: 'less', header: 'Less', width: 'w-[17%]', card: 'detail', cell: (r) => <span>{Number(r.discount) > 0 ? <span className="block">Discount {money(r.discount)}</span> : null}{Number(r.withheld) > 0 ? <span className="block">Tax withheld {money(r.withheld)}{r.certificateId === null ? null : <>{' '}<Link href={`/vendor/certificates/${r.certificateId}`} className="font-semibold text-indigo-600 hover:underline">Certificate</Link></>}</span> : null}</span> },
          { id: 'destination', header: 'To', width: 'w-[12%]', card: 'detail', cell: (r) => r.destination },
          { id: 'amount', header: 'Paid to you', width: 'w-[14%]', align: 'right', card: 'end', cell: (r) => <span className="font-semibold tabular-nums">{r.currency} {money(r.amount)}</span> },
        ]}
      />
    </div>
  );
}
