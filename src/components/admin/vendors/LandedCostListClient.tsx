'use client';

import Link from 'next/link';
import { use } from 'react';
import type { landedCostsAction } from '@/server/domains/vendors/landed-cost-actions';
import { LANDED_KINDS, LANDED_STATUS } from '@/lib/landed-cost';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, PageHeader, buttonClass } from '@/components/ui/screen-kit';

type Data = Extract<Awaited<ReturnType<typeof landedCostsAction>>, { ok: true }>['data'];

export function LandedCostListClient({ initialPromise }: { initialPromise: ReturnType<typeof landedCostsAction> }) {
  const res = use(initialPromise);
  return res.ok ? <List data={res.data} /> : <LoadFailed error={res.error} />;
}

function List({ data }: { data: Data }) {
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Landed costs" intro="Freight, duty and similar charges added to what received goods cost. To start one, open the received goods note and choose “Add a freight, duty or other charge”." actions={<Link href="/admin/vendors/receipts" className={buttonClass}>Received goods</Link>} />
      <DataList
        label="Landed costs"
        rows={data.rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/landed-costs/${r.id}`}
        empty="No charges have been added to goods."
        columns={[
          { id: 'number', header: 'Charge', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? 'Not posted yet' },
          { id: 'what', header: 'What', card: 'subtitle', cell: (r) => (<><span className="block font-semibold text-fg-strong">{LANDED_KINDS.find((k) => k.id === r.kind)?.label ?? r.kind}</span><span className="block text-xs font-normal text-fg-muted">{r.description}</span></>) },
          { id: 'on', header: 'On', width: 'w-[26%]', cell: (r) => `${r.note ?? 'a note'} from ${r.vendor}` },
          { id: 'ref', header: 'Reference', width: 'w-[14%]', cell: (r) => r.reference },
          { id: 'amount', header: 'Amount', width: 'w-[14%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.amount}</span> },
          { id: 'status', header: 'Status', width: 'w-[12%]', card: 'status', cell: (r) => { const s = LANDED_STATUS[r.status]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
        ]}
      />
    </div>
  );
}
