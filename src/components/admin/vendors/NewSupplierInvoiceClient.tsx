'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { startEntryAction } from '@/server/domains/vendors/invoice-entry-actions';
import { RouteModal } from '@/components/admin/RouteModal';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, Message, PageHeader, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

/** Recording a supplier invoice for a vendor: which order it is for and the number printed on the vendor's invoice. The vendor is the order's own. */
export function NewSupplierInvoiceClient({ variant }: { variant: 'page' | 'modal' }) {
  const uid = useId();
  const router = useRouter();
  const [order, setOrder] = useState<Choice | null>(null);
  const [no, setNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const leave = () => {
    if (variant === 'modal') router.back();
    else router.push('/admin/vendors/invoices');
  };
  const start = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (order === null) {
      setNotice({ kind: 'error', text: 'Choose the order this invoice is for.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await attempt(startEntryAction(order.id, no));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: 'problems' in res && res.problems?.vendorInvoiceNo !== undefined ? res.problems.vendorInvoiceNo : res.error });
      return;
    }
    router.replace(`/admin/vendors/invoices/drafts/${res.data.id}`);
  };
  const body = (
    <form onSubmit={(e) => void start(e)} aria-label="Record an invoice" className="space-y-5">
      <Message notice={notice} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ChoicePicker label="Order the invoice is for" source="invoice-entry-orders" choice={order} onChoice={setOrder} placeholder="Search by order number" />
        <Field id={`${uid}-no`} label="The vendor’s invoice number" hint="As printed on the invoice the vendor sent.">
          <input id={`${uid}-no`} className={fieldClass} value={no} maxLength={60} autoComplete="off" onChange={(e) => setNo(e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || no.trim() === ''} className={primaryClass}>{busy ? 'Starting…' : 'Start the invoice'}</button>
        <button type="button" className={buttonClass} onClick={leave}>Cancel</button>
      </div>
    </form>
  );
  if (variant === 'modal') return <RouteModal title="Record an invoice" onClose={() => router.back()} wide>{body}</RouteModal>;
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Record an invoice" intro="For an invoice a vendor sent on paper or by email. The lines start from what arrived and is not yet invoiced; you check them against the vendor’s invoice." />
      <div className={cardClass}>{body}</div>
    </div>
  );
}
