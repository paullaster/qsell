'use client';

import Link from 'next/link';
import type { poAction } from '@/server/domains/vendors/po-actions';
import { statusWords } from '@/lib/advance-payment';
import { DataList } from '@/components/ui/data-list/DataList';
import { Chip, cardClass, money, primaryClass } from '@/components/ui/screen-kit';

type Poview = Extract<Awaited<ReturnType<typeof poAction>>, { ok: true }>['data'];

/**
 * The advances of one order: a short table and the one button that starts another. The whole flow, approving, paying and setting it against
 * invoices, happens in the advance itself, under Finance; this only shows that it exists and links to it. The button opens the new-advance
 * form over this screen, already filled in from the order.
 */
export function AdvancePaymentCard({ view }: { view: Poview }) {
  const live = view.advances.some((a) => a.status === 'draft' || a.status === 'pending_approval' || a.status === 'approved' || a.status === 'paid');
  const canStart = view.can.advanceCreate && !live;
  if (view.advances.length === 0 && !canStart) return null;
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Advance payments">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-fg-strong">Advance payments</h3>
        {canStart ? <Link href={`/admin/finance/advances/new?source=purchase_order:${view.id}`} className={primaryClass}>New advance</Link> : null}
      </div>
      {view.advances.length === 0 ? null : (
        <DataList
          label="Advance payments of this order"
          rows={view.advances}
          rowKey={(a) => a.id}
          href={(a) => `/admin/finance/advances/${a.id}`}
          empty=""
          columns={[
            { id: 'number', header: 'Advance', width: 'w-[24%]', card: 'title', cell: (a) => a.number ?? 'Advance' },
            { id: 'amount', header: 'Amount', width: 'w-[26%]', align: 'right', card: 'end', cell: (a) => <span className="font-mono tabular-nums">{a.currency} {money(a.amount)}</span> },
            { id: 'used', header: 'Used', width: 'w-[26%]', align: 'right', cell: (a) => (a.status === 'paid' || a.status === 'applied' ? <span className="font-mono tabular-nums">{money(a.used)}</span> : null) },
            { id: 'status', header: 'Status', card: 'status', cell: (a) => { const s = statusWords({ status: a.status, kind: 'supplier', amount: a.amount, recovered: a.used }); return <Chip tone={s.tone}>{s.label}</Chip>; } },
          ]}
        />
      )}
    </section>
  );
}
