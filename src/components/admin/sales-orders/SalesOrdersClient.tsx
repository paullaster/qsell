'use client';

import { Suspense, use, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { salesOrdersPageAction } from '@/server/domains/selling/sales-order-actions';
import { creditSalesPageAction } from '@/server/domains/selling/credit-sale-actions';
import type { SalesOrderRow } from '@/server/domains/selling/sales-order-service';
import { Chip, LoadFailed, PageHeader, PageSkeleton, buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';
import { usePagedList } from '@/components/ui/usePagedList';
import { DataList } from '@/components/ui/data-list/DataList';
import { SalesOrderEditor } from './SalesOrderEditor';
import { orderHref } from '@/lib/order-links';
import { onOrdersChanged } from '@/lib/orders-changed';
import { useDate } from '@/components/business-time';

type FirstPage = Awaited<ReturnType<typeof salesOrdersPageAction>>;

/** The two lists this screen draws: the orders staff take, and the sales made to a customer's account. */
const VARIANTS = {
  sales_order: { title: 'Sales orders', intro: "Orders staff take for a customer: by phone, at the counter for later, or for an account. The customer's credit and the company's settings are applied when you place one.", create: 'New sales order', empty: 'No sales orders yet.', search: 'Find a sales order', aria: 'Sales orders', load: salesOrdersPageAction },
  credit_sale: { title: 'Credit sales', intro: "Sales to a customer's account, invoiced at once. The customer's credit limit and days, and the company's settings, are applied when you place one.", create: 'New credit sale', empty: 'No credit sales yet.', search: 'Find a credit sale', aria: 'Credit sales', load: creditSalesPageAction },
} as const;
export type ListVariant = keyof typeof VARIANTS;

export function SalesOrdersClient({ firstPromise, variant = 'sales_order' }: { firstPromise: Promise<FirstPage>; variant?: ListVariant }) {
  return (
    <div className="w-full space-y-5">
      <Suspense fallback={<PageSkeleton label="Loading the sales orders" />}>
        <Loaded firstPromise={firstPromise} variant={variant} />
      </Suspense>
    </div>
  );
}

function Loaded({ firstPromise, variant }: { firstPromise: Promise<FirstPage>; variant: ListVariant }) {
  const first = use(firstPromise);
  if (!first.ok) return <LoadFailed error={first.error} />;
  return <Body first={first} variant={variant} />;
}

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'sky' | 'gray'> = { pending: 'amber', processing: 'sky', shipped: 'sky', delivered: 'green', cancelled: 'red' };

function Body({ first, variant }: { first: Extract<FirstPage, { ok: true }>; variant: ListVariant }) {
  const date = useDate();
  const v = VARIANTS[variant];
  const [typed, setTyped] = useState('');
  const query = useDebouncedValue(typed, 300);
  const [creating, setCreating] = useState(false);
  const [placed, setPlaced] = useState<string | null>(null);
  const list = usePagedList<SalesOrderRow, { query: string }>({
    filters: { query },
    initialPage: { ok: true, data: { rows: first.data.rows, nextCursor: first.data.nextCursor } },
    load: async (filters, cursor) => {
      const result = await v.load({ query: filters.query, cursor });
      return result.ok ? { ok: true, data: { rows: result.data.rows, nextCursor: result.data.nextCursor } } : result;
    },
  });
  // An order opened over this list was changed: the rows are read again.
  useEffect(() => onOrdersChanged(list.reload), [list.reload]);
  return (
    <>
      <PageHeader
        title={v.title}
        intro={v.intro}
        actions={first.data.canCreate && !creating ? <button type="button" className={primaryClass} onClick={() => { setPlaced(null); setCreating(true); }}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />{v.create}</button> : null}
      />
      {placed === null ? null : <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-fg" data-testid="order-placed">{placed}</p>}
      {creating ? (
        <SalesOrderEditor
          variant={variant}
          onCancel={() => setCreating(false)}
          onPlaced={(text) => {
            setCreating(false);
            setPlaced(text);
            list.reload();
          }}
        />
      ) : null}
      <div>
        <label htmlFor="sales-order-search" className="mb-1 block text-sm font-medium text-fg-muted">{v.search}</label>
        <input id="sales-order-search" type="search" className={fieldClass} placeholder="Order number or customer" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} />
      </div>
      {list.phase === 'error' ? <p role="alert" className="text-sm text-red-700">{list.error} <button type="button" className={buttonClass} onClick={list.retry}>Try again</button></p> : null}
      <DataList
        label={v.aria}
        rows={list.rows}
        rowKey={(r) => r.id}
        rowTestId="sales-order"
        loading={list.phase === 'loading'}
        empty={query === '' ? v.empty : 'No order matches that.'}
        columns={[
          { id: 'number', header: 'Order', width: 'w-[16%]', card: 'title', cell: (r) => r.orderNumber },
          { id: 'customer', header: 'Customer', card: 'subtitle', cell: (r) => r.customerName },
          { id: 'date', header: 'Date', width: 'w-[14%]', card: 'detail', cell: (r) => date(r.createdAt) },
          { id: 'status', header: 'Status', width: 'w-[22%]', card: 'status', cell: (r) => (
            <span className="flex flex-wrap items-center gap-1.5">
              <Chip tone={STATUS_TONE[r.status] ?? 'gray'}>{r.status}</Chip>
              <Chip tone={r.paymentStatus === 'paid' ? 'green' : 'gray'}>{r.paymentStatus.replaceAll('_', ' ')}</Chip>
              {r.approvalStatus === 'pending' ? <Chip tone="amber">Waiting for approval</Chip> : null}
            </span>
          ) },
          { id: 'total', header: 'Total', width: 'w-[14%]', align: 'right', card: 'end', cell: (r) => <span className="font-mono tabular-nums">{r.currency} {r.total.toLocaleString()}</span> },
          { id: 'open', header: 'Open', width: 'w-[12%]', align: 'right', card: 'hidden', cell: (r) => <Link href={orderHref(r.id)} className={`${buttonClass} relative z-10`} aria-label={`Open order ${r.orderNumber}`}>Open order</Link> },
        ]}
        href={(r) => orderHref(r.id)}
        onMore={list.cursor === null ? undefined : list.loadMore}
        moreBusy={list.phase === 'more'}
      />
    </>
  );
}
