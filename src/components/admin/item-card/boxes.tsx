'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import Link from 'next/link';
import { Suspense, use, type ReactNode } from 'react';
import {
  DISCOUNT_KIND_WORDS,
  expiryWords,
  figure,
  LOT_STATE_WORDS,
  PURCHASE_STATUS_WORDS,
  REACH_WORDS,
  type BatchRow,
  type BinStockRow,
  type CostFacts,
  type CoverageFacts,
  type ItemHeader,
  type LocationStockRow,
  type OnOrderRow,
} from '@/lib/item-card';
import { Chip, LoadFailed, money } from '@/components/ui/screen-kit';
import { useDate } from '@/components/business-time';
import { productEditHref } from '@/lib/product-edit-link';
import type { SettingsResult } from '@/server/domains/settings/action-runner';

export type Answer<T> = Promise<SettingsResult<T>>;

/** One fact box: its own heading, its own loading and failure, so one slow or refused box never holds back the rest. */
export function Box({ title, note, children, id }: { title: string; note?: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={`${id}-title`} className="rounded-xl border border-line bg-surface-raised p-4 sm:p-5" data-box={id}>
      <h3 id={`${id}-title`} className="text-sm font-semibold text-fg-strong">
        {title}
      </h3>
      {note === undefined ? null : <p className="mt-0.5 text-xs text-fg-muted">{note}</p>}
      <div className="mt-3">
        <Suspense
          fallback={
            <LiveRegion as="div" kind="status" aria-busy="true" className="space-y-2">
              <span className="sr-only">Loading {title.toLowerCase()}…</span>
              <div className="h-4 w-2/3 animate-pulse rounded bg-surface-sunken" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-surface-sunken" />
            </LiveRegion>
          }
        >
          {children}
        </Suspense>
      </div>
    </section>
  );
}

const DISCOUNT_STATE: Record<string, { tone: 'green' | 'amber' | 'gray'; words: string }> = {
  active: { tone: 'green', words: 'Running' },
  paused: { tone: 'amber', words: 'Paused' },
  draft: { tone: 'gray', words: 'Draft' },
};

const Quiet = ({ children }: { children: ReactNode }) => <p className="text-sm text-fg-muted">{children}</p>;

export function HeaderBox({ answer, canEdit }: { answer: Answer<ItemHeader>; canEdit: boolean }) {
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const h = result.data;
  const tiles: { label: string; value: string; hint?: string }[] = [
    { label: 'On hand', value: figure(h.onHand), hint: h.unitCode ?? undefined },
    { label: 'Promised', value: figure(h.reserved), hint: 'held for orders' },
    { label: 'Available', value: figure(h.available), hint: 'can be sold now' },
    { label: 'On order', value: figure(h.onOrder), hint: 'from vendors' },
    { label: 'On its way', value: figure(h.onItsWay), hint: 'on transfers' },
  ];
  return (
    <header className="rounded-xl border border-line bg-surface-raised p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold break-words text-fg-strong">{h.name}</h2>
          <p className="mt-0.5 text-sm text-fg-muted">
            <span className="font-mono">{h.sku}</span>
            {h.stockCode !== h.sku ? <> · stock code <span className="font-mono">{h.stockCode}</span></> : null}
            {h.categoryName === '' ? null : <> · {h.categoryName}</>}
            {h.brand === null || h.brand === '' ? null : <> · {h.brand}</>}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Chip tone={h.isActive ? 'green' : 'gray'}>{h.isActive ? 'In use' : 'Switched off'}</Chip>
            {h.isSellable ? null : <Chip tone="amber">Not for sale</Chip>}
            {h.showOnWebShop ? <Chip tone="sky">On the web shop</Chip> : null}
            {h.tracking === 'none' ? null : <Chip tone="gray">{h.tracking === 'lot_expiry' ? 'Followed by batch and expiry' : 'Followed by batch'}</Chip>}
            {h.inventoryKind === 'inventory' ? null : <Chip tone="gray">Not kept in stock</Chip>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <Link
              href={productEditHref(h.id)}
              scroll={false}
              className="inline-flex min-h-10 items-center rounded-lg border border-line bg-surface-raised px-3 text-sm font-medium text-fg-strong hover:bg-surface-sunken"
            >
              Edit item
            </Link>
          ) : null}
          <Link href="/admin/products" className="inline-flex min-h-10 items-center rounded-lg px-3 text-sm text-fg-muted hover:bg-surface-sunken">
            All products
          </Link>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg bg-surface-sunken p-3">
            <dt className="text-xs text-fg-muted">{t.label}</dt>
            <dd className="mt-0.5 text-2xl font-bold tabular-nums text-fg-strong">{t.value}</dd>
            {t.hint === undefined ? null : <dd className="text-[11px] text-fg-muted">{t.hint}</dd>}
          </div>
        ))}
      </dl>
    </header>
  );
}

export function LocationsBox({ answer }: { answer: Answer<LocationStockRow[]> }) {
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const rows = result.data;
  if (rows.length === 0) return <Quiet>No stock of this item has been recorded at any place.</Quiet>;
  return (
    <>
      <div className="hidden md:block">
        <table className="w-full text-sm" aria-label="Stock at each place">
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              <th scope="col" className="border-b border-line py-1.5 pr-2">Place</th>
              <th scope="col" className="border-b border-line p-1.5 text-right">On hand</th>
              <th scope="col" className="border-b border-line p-1.5 text-right">Promised</th>
              <th scope="col" className="border-b border-line p-1.5 text-right">Cannot be sold</th>
              <th scope="col" className="border-b border-line p-1.5 text-right">Available</th>
              <th scope="col" className="border-b border-line py-1.5 pl-1.5 text-left">Unit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.locationId} data-location={r.code}>
                <th scope="row" className="border-b border-line py-2 pr-2 text-left font-medium text-fg-strong">
                  {r.name}
                  <span className="ml-2 font-mono text-[11px] font-normal text-fg-muted">{r.code}</span>
                  {r.isActive ? null : <span className="ml-2"><Chip tone="gray">Switched off</Chip></span>}
                  {r.isActive && !r.isSellable ? <span className="ml-2"><Chip tone="amber">Not for sale</Chip></span> : null}
                </th>
                <td className="border-b border-line p-1.5 text-right tabular-nums">{figure(r.onHand)}</td>
                <td className="border-b border-line p-1.5 text-right tabular-nums">{figure(r.reserved)}</td>
                <td className="border-b border-line p-1.5 text-right tabular-nums">{figure(r.unavailable)}</td>
                <td className="border-b border-line p-1.5 text-right font-semibold tabular-nums">{figure(r.available)}</td>
                <td className="border-b border-line py-1.5 pl-1.5 text-left">{r.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label="Stock at each place">
        {rows.map((r) => (
          <li key={r.locationId} className="rounded-lg border border-line p-3" data-location={r.code}>
            <p className="text-sm font-semibold break-words text-fg-strong">
              {r.name} <span className="font-mono text-[11px] font-normal text-fg-muted">{r.code}</span>
            </p>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 text-xs">
              <dt className="text-fg-muted">On hand</dt>
              <dd className="text-right tabular-nums">{figure(r.onHand)}</dd>
              <dt className="text-fg-muted">Promised</dt>
              <dd className="text-right tabular-nums">{figure(r.reserved)}</dd>
              <dt className="text-fg-muted">Cannot be sold</dt>
              <dd className="text-right tabular-nums">{figure(r.unavailable)}</dd>
              <dt className="font-semibold text-fg">Available</dt>
              <dd className="text-right font-semibold tabular-nums">{figure(r.available)}</dd>
              <dt className="text-fg-muted">Unit</dt>
              <dd className="text-right">{r.unit}</dd>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

export function OnOrderBox({ answer }: { answer: Answer<OnOrderRow[]> }) {
  const date = useDate();
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  if (result.data.length === 0) return <Quiet>Nothing is on order from vendors.</Quiet>;
  return (
    <ul className="divide-y divide-line" aria-label="Open purchase orders for this item">
      {result.data.map((o) => (
        <li key={o.poId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm" data-order={o.number ?? o.poId}>
          <div className="min-w-0">
            <Link href={`/admin/vendors/orders/${o.poId}`} className="font-medium text-indigo-700 hover:underline">
              {o.number ?? 'Order not yet numbered'}
            </Link>
            <span className="text-fg-muted"> · {o.vendorName}</span>
            <p className="text-xs text-fg-muted">
              {PURCHASE_STATUS_WORDS[o.status] ?? o.status}
              {o.expectedDate === null ? '' : `, expected ${date(`${o.expectedDate}T00:00:00Z`)}`}
            </p>
          </div>
          <p className="text-right tabular-nums">
            <span className="font-semibold">{figure(o.open)}</span> to come
            <span className="block text-xs text-fg-muted">
              {figure(o.ordered)} ordered{o.received > 0 ? `, ${figure(o.received)} received` : ''}
              {o.cancelled > 0 ? `, ${figure(o.cancelled)} cancelled` : ''}
            </span>
          </p>
        </li>
      ))}
    </ul>
  );
}

export function BatchesBox({ answer, today }: { answer: Answer<BatchRow[]>; today: string }) {
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  if (result.data.length === 0) return <Quiet>No batches with stock left.</Quiet>;
  return (
    <ul className="divide-y divide-line" aria-label="Batches with stock left">
      {result.data.map((b) => (
        <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm" data-batch={b.code}>
          <div className="min-w-0">
            <span className="font-mono font-medium text-fg-strong">{b.code}</span>
            {b.supplierLot === null || b.supplierLot === '' ? null : <span className="text-fg-muted"> · vendor&apos;s {b.supplierLot}</span>}
            <p className="text-xs text-fg-muted">{expiryWords(b.expiresOn, today)}</p>
          </div>
          <p className="text-right tabular-nums">
            <span className="font-semibold">{figure(b.onHand)}</span>
            <span className="ml-2">{b.state === 'ok' ? null : <Chip tone={b.state === 'hold' ? 'amber' : 'red'}>{LOT_STATE_WORDS[b.state] ?? b.state}</Chip>}</span>
          </p>
        </li>
      ))}
    </ul>
  );
}

export function BinsBox({ answer }: { answer: Answer<BinStockRow[]> }) {
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const rows = result.data;
  if (rows.length === 0) return <Quiet>This item is not held in any bin.</Quiet>;
  // Quantities are in the item's own unit, so one total says how much sits in bins in all.
  const total = Math.round(rows.reduce((n, r) => n + r.onHand, 0) * 1000) / 1000;
  const promised = Math.round(rows.reduce((n, r) => n + r.allocated, 0) * 1000) / 1000;
  const unit = rows[0]?.unit ?? '';
  return (
    <>
      <div className="hidden md:block">
        <table className="w-full text-sm" aria-label="Bins holding this item">
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              <th scope="col" className="border-b border-line py-1.5 pr-2">Branch</th>
              <th scope="col" className="border-b border-line p-1.5">Location</th>
              <th scope="col" className="border-b border-line p-1.5">Bin</th>
              <th scope="col" className="border-b border-line p-1.5">Batch</th>
              <th scope="col" className="border-b border-line p-1.5">Expires</th>
              <th scope="col" className="border-b border-line p-1.5 text-right">On hand</th>
              <th scope="col" className="border-b border-line p-1.5 text-right">Promised</th>
              <th scope="col" className="border-b border-line p-1.5">Unit</th>
              <th scope="col" className="border-b border-line py-1.5 pl-1.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={`${b.binId}-${b.lotCode ?? ''}`} data-bin={b.binCode}>
                <td className="border-b border-line py-2 pr-2">{b.branchName ?? ''}</td>
                <td className="border-b border-line p-1.5">
                  <span className="font-medium text-fg-strong">{b.locationName}</span>
                  <span className="ml-2 font-mono text-[11px] text-fg-muted">{b.locationCode}</span>
                </td>
                <td className="border-b border-line p-1.5 font-mono font-medium text-fg-strong">{b.binCode === 'UNASSIGNED' ? 'Unassigned' : b.binCode}</td>
                <td className="border-b border-line p-1.5">{b.lotCode ?? ''}</td>
                <td className="border-b border-line p-1.5 tabular-nums">{b.expiresOn ?? ''}</td>
                <td className="border-b border-line p-1.5 text-right font-semibold tabular-nums">{figure(b.onHand)}</td>
                <td className="border-b border-line p-1.5 text-right tabular-nums">{b.allocated > 0 ? figure(b.allocated) : ''}</td>
                <td className="border-b border-line p-1.5">{b.unit}</td>
                <td className="border-b border-line py-1.5 pl-1.5">{b.unavailable ? <Chip tone="amber">Cannot be sold</Chip> : null}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold text-fg-strong">
              <th scope="row" colSpan={5} className="py-2 pr-2 text-left">Total in bins</th>
              <td className="p-1.5 text-right tabular-nums" data-testid="bins-total">{figure(total)}</td>
              <td className="p-1.5 text-right tabular-nums">{promised > 0 ? figure(promised) : ''}</td>
              <td className="p-1.5">{unit}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label="Bins holding this item">
        {rows.map((b) => (
          <li key={`${b.binId}-${b.lotCode ?? ''}`} className="rounded-lg border border-line p-3" data-bin={b.binCode}>
            <p className="text-sm font-semibold break-words text-fg-strong">
              <span className="font-mono">{b.binCode === 'UNASSIGNED' ? 'Unassigned' : b.binCode}</span>
              <span className="font-normal text-fg-muted"> · {b.locationName}{b.branchName === null ? '' : `, ${b.branchName}`}</span>
            </p>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 text-xs">
              <dt className="text-fg-muted">On hand</dt>
              <dd className="text-right font-semibold tabular-nums">{figure(b.onHand)}</dd>
              <dt className="text-fg-muted">Unit</dt>
              <dd className="text-right">{b.unit}</dd>
              {b.allocated > 0 ? (<><dt className="text-fg-muted">Promised</dt><dd className="text-right tabular-nums">{figure(b.allocated)}</dd></>) : null}
              {b.lotCode === null ? null : (<><dt className="text-fg-muted">Batch</dt><dd className="text-right">{b.lotCode}</dd></>)}
              {b.expiresOn === null ? null : (<><dt className="text-fg-muted">Expires</dt><dd className="text-right tabular-nums">{b.expiresOn}</dd></>)}
            </dl>
            {b.unavailable ? <p className="mt-1.5"><Chip tone="amber">Cannot be sold</Chip></p> : null}
          </li>
        ))}
        <li className="flex justify-between rounded-lg bg-surface-sunken px-3 py-2 text-sm font-semibold text-fg-strong">
          <span>Total in bins</span>
          <span className="tabular-nums">{figure(total)} {unit}</span>
        </li>
      </ul>
    </>
  );
}

export function CostBox({ answer }: { answer: Answer<CostFacts> }) {
  const date = useDate();
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const c = result.data;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      <dt className="text-fg-muted">Average cost</dt>
      <dd className="text-right font-semibold tabular-nums">{money(String(c.average))}</dd>
      <dt className="text-fg-muted">Last receipt</dt>
      <dd className="text-right tabular-nums">
        {c.lastReceiptCost === null ? 'Never received' : money(String(c.lastReceiptCost))}
        {c.lastReceiptAt === null ? null : <span className="block text-xs text-fg-muted">{date(c.lastReceiptAt)}</span>}
      </dd>
      <dt className="text-fg-muted">Last bought from</dt>
      <dd className="text-right">{c.lastVendorName ?? 'No vendor on record'}</dd>
      <dt className="text-fg-muted">Stock is worth</dt>
      <dd className="text-right font-semibold tabular-nums">{money(String(c.stockValue))}</dd>
    </dl>
  );
}

export function CoverageBox({ answer, canManage, productId }: { answer: Answer<CoverageFacts>; canManage: boolean; productId: string }) {
  const date = useDate();
  const result = use(answer);
  if (!result.ok) return <LoadFailed error={result.error} />;
  const { discounts, priceLists } = result.data;
  return (
    <div className="space-y-4">
      <div>
        <h4 className="text-xs font-semibold text-fg">Discounts that reach this item</h4>
        {discounts.length === 0 ? (
          <Quiet>No discount reaches it.</Quiet>
        ) : (
          <ul className="mt-1 divide-y divide-line" aria-label="Discounts that reach this item">
            {discounts.map((d) => (
              <li key={d.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm" data-discount={d.code}>
                <div className="min-w-0">
                  <Link href={`/admin/pricing/discounts/${d.id}`} className="font-medium text-indigo-700 hover:underline">
                    {d.name}
                  </Link>
                  <span className="ml-2 font-mono text-[11px] text-fg-muted">{d.code}</span>
                  <p className="text-xs text-fg-muted">
                    {DISCOUNT_KIND_WORDS[d.kind] ?? d.kind} · {REACH_WORDS[d.via]}
                  </p>
                </div>
                <p className="text-right text-xs text-fg-muted">
                  <Chip tone={DISCOUNT_STATE[d.status]?.tone ?? 'gray'}>{DISCOUNT_STATE[d.status]?.words ?? 'Draft'}</Chip>
                  <span className="block">
                    from {date(d.validFrom)}
                    {d.validTo === null ? '' : ` to ${date(d.validTo)}`}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <Link
            href={`/admin/pricing/discounts/new?product=${encodeURIComponent(productId)}`}
            className="mt-2 inline-flex min-h-10 items-center rounded-lg border border-line bg-surface-raised px-3 text-sm font-medium text-fg-strong hover:bg-surface-sunken"
          >
            New discount for this item
          </Link>
        ) : null}
      </div>
      <div>
        <h4 className="text-xs font-semibold text-fg">Price lists with a price for it</h4>
        {priceLists.length === 0 ? (
          <Quiet>It is on no price list.</Quiet>
        ) : (
          <ul className="mt-1 divide-y divide-line" aria-label="Price lists with a price for this item">
            {priceLists.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm" data-list={l.code}>
                <div className="min-w-0">
                  <Link href={`/admin/pricing/lists/${l.id}`} className="font-medium text-indigo-700 hover:underline">
                    {l.name}
                  </Link>
                  <span className="ml-2 font-mono text-[11px] text-fg-muted">{l.code}</span>
                  <p className="text-xs text-fg-muted">
                    {l.kind === 'contract' ? 'Contract' : 'List'} · {l.status === 'active' ? 'In use' : 'Draft'}
                  </p>
                </div>
                <p className="text-right tabular-nums">
                  <span className="font-semibold">
                    {l.currency} {money(String(l.price))}
                  </span>
                  <span className="block text-xs text-fg-muted">
                    from {date(l.validFrom)}
                    {l.validTo === null ? '' : ` to ${date(l.validTo)}`}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
