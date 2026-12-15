'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { vendorCreditsAction } from '@/server/domains/vendors/credit-memo-portal-actions';
import { CREDIT_STATE } from '@/lib/vendor-credit-memo';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, money, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Page = Extract<Awaited<ReturnType<typeof vendorCreditsAction>>, { ok: true }>['data'];

export function CreditsListClient({ initialPromise }: { initialPromise: ReturnType<typeof vendorCreditsAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

/** The credit notes the business has sent, newest first, with the invoice each is for and the one to correct marked. */
function ListView({ initial }: { initial: Page }) {
  const [rows, setRows] = useState(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    const res = await attempt(vendorCreditsAction(next));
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
      <PageHeader title="Credit notes" actions={<><Link href="/vendor" className={buttonClass}>Back</Link><Link href="/vendor/credits/new" className={primaryClass}>New credit note</Link></>} />
      <Message notice={notice} />
      <DataList
        label="Credit notes"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/vendor/credits/${r.id}`}
        empty="You have not made a credit note yet."
        onMore={next === null ? undefined : () => void more()}
        moreBusy={busy}
        columns={[
          { id: 'credit', header: 'Your credit note', card: 'title', cell: (r) => <span><span className="font-semibold">{r.vendorCreditNo}</span>{r.number === null ? <span className="block text-xs text-fg-muted">Not sent yet</span> : <span className="block text-xs text-fg-muted">Our number {r.number}</span>}</span> },
          { id: 'invoice', header: 'For invoice', width: 'w-[18%]', card: 'subtitle', cell: (r) => r.invoiceNo },
          { id: 'total', header: 'Total', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => `${r.currency} ${money(r.total)}` },
          { id: 'status', header: 'Status', width: 'w-[26%]', card: 'status', cell: (r) => { const s = CREDIT_STATE[r.state]; return <span className="flex flex-wrap gap-1.5">{r.needsAction ? <Chip tone="amber">Please correct</Chip> : null}<Chip tone={s.tone}>{s.label}</Chip></span>; } },
        ]}
      />
    </div>
  );
}
