'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { runListAction } from '@/server/domains/vendors/payment-run-actions';
import { RUN_STATUS } from '@/lib/vendor-payment-run';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, Message, PageHeader, attempt, buttonClass, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

type Page = Extract<Awaited<ReturnType<typeof runListAction>>, { ok: true }>['data'];

export function PaymentRunListClient({ initialPromise }: { initialPromise: ReturnType<typeof runListAction> }) {
  const res = use(initialPromise);
  return res.ok ? <ListView initial={res.data} /> : <LoadFailed error={res.error} />;
}

function ListView({ initial }: { initial: Page }) {
  const [rows, setRows] = useState(initial.rows);
  const [next, setNext] = useState(initial.next);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    const res = await attempt(runListAction({ before: next }));
    setBusy(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: res.error });
      return;
    }
    setRows((r) => [...r, ...res.data.rows]);
    setNext(res.data.next);
  };
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Payment runs" intro="Pay many vendors together: suggest what is due, approve it as one, then release it as a bank file or a cheque run." actions={<><Link href="/admin/vendors/payments" className={buttonClass}>All payments</Link><Link href="/admin/vendors/payments/runs/new" className={primaryClass}>New run</Link></>} />
      <Message notice={notice} />
      <DataList
        label="Payment runs"
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/payments/runs/${r.id}`}
        empty="There are no payment runs yet."
        columns={[
          { id: 'number', header: 'Run', width: 'w-[16%]', card: 'title', cell: (r) => r.number },
          { id: 'vendors', header: 'Vendors', width: 'w-[12%]', align: 'right', cell: (r) => <span className="tabular-nums">{r.count}</span> },
          { id: 'date', header: 'Pay on', width: 'w-[18%]', card: 'subtitle', cell: (r) => r.executionDate },
          { id: 'total', header: 'Total', width: 'w-[18%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.total} {r.currency}</span> },
          { id: 'status', header: 'Status', width: 'w-[16%]', card: 'status', cell: (r) => { const s = RUN_STATUS[r.status]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
        ]}
        onMore={next === null ? undefined : () => void more()}
        moreBusy={busy}
      />
      {next === null ? null : <button type="button" className={buttonClass} disabled={busy} onClick={() => void more()}>Show older runs</button>}
    </div>
  );
}
