'use client';

import Link from 'next/link';
import { use } from 'react';
import type { contractsAction } from '@/server/domains/vendors/contract-actions';
import { CONTRACT_STATUS } from '@/lib/vendor-contract';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, LoadFailed, PageHeader, primaryClass } from '@/components/ui/screen-kit';

type Data = Extract<Awaited<ReturnType<typeof contractsAction>>, { ok: true }>['data'];

export function ContractListClient({ initialPromise }: { initialPromise: ReturnType<typeof contractsAction> }) {
  const res = use(initialPromise);
  return res.ok ? <List data={res.data} /> : <LoadFailed error={res.error} />;
}

function List({ data }: { data: Data }) {
  return (
    <div className="w-full space-y-5">
      <PageHeader title="Vendor contracts" intro="Agreed prices for a period, with limits. Orders are called off a contract at its prices." actions={data.can.create ? <Link href="/admin/vendors/contracts/new" className={primaryClass}>New contract</Link> : undefined} />
      <DataList
        label="Contracts"
        rows={data.rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/vendors/contracts/${r.id}`}
        empty="There are no contracts yet."
        columns={[
          { id: 'number', header: 'Contract', width: 'w-[14%]', card: 'title', cell: (r) => r.number ?? 'Draft' },
          { id: 'title', header: 'For', card: 'subtitle', cell: (r) => (<><span className="block font-semibold text-fg-strong">{r.title}</span><span className="block text-xs font-normal text-fg-muted">{r.vendor}</span></>) },
          { id: 'period', header: 'Period', width: 'w-[22%]', cell: (r) => `${r.validFrom} to ${r.validTo}` },
          { id: 'max', header: 'Up to', width: 'w-[16%]', align: 'right', card: 'end', cell: (r) => (r.maxValue === null ? null : `${r.maxValue} ${r.currency}`) },
          { id: 'status', header: 'Status', width: 'w-[14%]', card: 'status', cell: (r) => { const s = CONTRACT_STATUS[r.status]; return <Chip tone={s.tone}>{s.label}</Chip>; } },
        ]}
      />
    </div>
  );
}
