'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { vendorInvoicesAction } from '@/server/domains/vendors/invoice-portal-actions';
import { INVOICE_STATE } from '@/lib/supplier-invoice';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Page = Extract<Awaited<ReturnType<typeof vendorInvoicesAction>>, { ok: true }>['data'];

export function InvoicesListClient({ initialPromise }: { initialPromise: ReturnType<typeof vendorInvoicesAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

/** The invoices the business has made, newest first, with where each stands and the one to correct marked. */
function ListView({ initial }: { initial: Page }) {
  const [rows, setRows] = useState(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    const res = await attempt(vendorInvoicesAction(next));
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
      <PageHeader title="Invoices" actions={<><Link href="/vendor" className={buttonClass}>Back</Link><Link href="/vendor/invoices/new" className={primaryClass}>New invoice</Link></>} />
      <Message notice={notice} />
      <DataList
        label="Invoices"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/vendor/invoices/${r.id}`}
        empty="You have not made an invoice yet."
        onMore={next === null ? undefined : () => void more()}
        moreBusy={busy}
        columns={[
          { id: 'invoice', header: 'Your invoice', card: 'title', cell: (r) => <span><span className="font-semibold">{r.vendorInvoiceNo}</span>{r.number === null ? <span className="block text-xs text-fg-muted">Not sent yet</span> : <span className="block text-xs text-fg-muted">Our number {r.number}</span>}</span> },
          { id: 'order', header: 'Order', width: 'w-[16%]', card: 'subtitle', cell: (r) => r.orderNumber },
          { id: 'total', header: 'Amount inclusive of VAT', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => `${r.currency} ${money(r.total)}` },
          { id: 'cu', header: 'CU invoice number', width: 'w-[14%]', card: 'detail', cell: (r) => r.cuInvoiceNo },
          { id: 'status', header: 'Status', width: 'w-[26%]', card: 'status', cell: (r) => { const s = INVOICE_STATE[r.state]; return <span className="flex flex-wrap gap-1.5">{r.needsAction ? <Chip tone="amber">Please correct</Chip> : null}<Chip tone={s.tone}>{s.label}</Chip></span>; } },
        ]}
      />
    </div>
  );
}
