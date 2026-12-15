import { DataList } from '@/components/ui/data-list/DataList';
import { amountText, priceText, quoteLineAmounts } from '@/lib/rfq';

export interface AwardedRow {
  id: string;
  description: string;
  /** Who it was awarded to; left out on the vendor's own screen, where it is always the vendor. */
  vendor: string | null;
  quantity: string;
  unit: string;
  unitPrice: string;
  taxRate: string;
  taxLabel: string | null;
}

/** What was awarded line by line, with the tax and what each line comes to, and the totals under it. */
export function AwardedLines({ rows, currency }: { rows: readonly AwardedRow[]; currency: string }) {
  const worked = rows.map((r) => ({ r, a: quoteLineAmounts(r.unitPrice, r.quantity, r.taxRate) }));
  const net = worked.reduce((n, w) => n + w.a.net, 0);
  const tax = worked.reduce((n, w) => n + w.a.tax, 0);
  const showVendor = rows.some((r) => r.vendor !== null);
  return (
    <div className="space-y-3">
      <DataList
        label="Awarded lines"
        rows={worked}
        rowKey={(w) => w.r.id}
        empty="Nothing has been awarded."
        from="lg"
        columns={[
          { id: 'item', header: 'Item', card: 'title', cell: (w) => w.r.description },
          ...(showVendor ? [{ id: 'vendor', header: 'Vendor', width: 'w-[18%]', card: 'detail' as const, cell: (w: (typeof worked)[number]) => w.r.vendor }] : []),
          { id: 'qty', header: 'Quantity', width: 'w-[10%]', align: 'right' as const, card: 'detail' as const, cell: (w: (typeof worked)[number]) => w.r.quantity },
          { id: 'unit', header: 'Unit', width: 'w-[7%]', card: 'detail' as const, cell: (w: (typeof worked)[number]) => (w.r.unit === '' ? null : w.r.unit) },
          { id: 'price', header: `Unit price (${currency})`, width: 'w-[13%]', align: 'right' as const, card: 'detail' as const, cell: (w: (typeof worked)[number]) => priceText(w.r.unitPrice) },
          { id: 'tax', header: 'Tax', width: 'w-[14%]', card: 'detail' as const, cell: (w: (typeof worked)[number]) => (w.a.tax === 0 && w.r.taxLabel === null ? null : (w.r.taxLabel ?? `${String(Number(w.r.taxRate))}%`)) },
          { id: 'amount', header: `Amount (${currency})`, width: 'w-[14%]', align: 'right' as const, card: 'end' as const, cell: (w: (typeof worked)[number]) => amountText(w.a.total) },
        ]}
      />
      <dl className="ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm tabular-nums">
        <dt className="text-fg-muted">Before tax</dt><dd className="text-right">{amountText(net)}</dd>
        {tax === 0 ? null : <><dt className="text-fg-muted">Tax</dt><dd className="text-right">{amountText(tax)}</dd></>}
        <dt className="font-bold text-fg-strong">Total ({currency})</dt><dd className="text-right font-bold text-fg-strong">{amountText(net + tax)}</dd>
      </dl>
    </div>
  );
}
