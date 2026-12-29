'use client';

import { Tell } from '@/components/feedback/Tell';
import { useCallback, useEffect, useState } from 'react';
import { issuePartInvoiceAction, orderBillingViewAction, partInvoicePdfAction, previewPartInvoiceAction } from '@/server/domains/selling/partial-billing-actions';
import type { OrderBillingView } from '@/server/domains/selling/partial-billing-service';
import type { PlannedBilling } from '@/server/domains/selling/domain/partial-billing';
import { Chip, buttonClass, cardClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { useDebouncedValue } from '@/components/ui/useDebouncedValue';

const money = (currency: string, amount: number): string => `${currency} ${amount.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Invoicing part of an order: what is ordered, invoiced and left on each line, the part invoices already made, and (when the company
 * has switched it on) a part invoice for the quantities typed or for everything that is left. The server works out every amount.
 */
function PreviewLine({ shown, currency }: { shown: { plan: PlannedBilling | null; error: string | null } | null; currency: string }) {
  if (shown === null) return null;
  if (shown.plan === null) return <p role="alert" className="text-sm text-amber-700" data-testid="part-preview-problem">{shown.error}</p>;
  const extra = shown.plan.remainderCents > 0 ? ` (including ${money(currency, shown.plan.remainderCents / 100)} for delivery and the rest of the order)` : '';
  return <p className="text-sm font-semibold text-fg-strong" data-testid="part-preview">This invoice: {money(currency, shown.plan.totalCents / 100)}{extra}{shown.plan.finishesOrder ? ' · finishes the order' : ''}</p>;
}

export function PartInvoicePanel({ orderId, currency, onIssued, initialView = null }: { orderId: string; currency: string; onIssued: (text: string) => void; /** The table as the server already sent it with the answer the screen asked for, so it is not asked for again. */ initialView?: OrderBillingView | null }) {
  const [view, setView] = useState<OrderBillingView | null>(initialView);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ for: string; plan: PlannedBilling | null; error: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await orderBillingViewAction(orderId);
    if (!r.ok) setLoadError(r.error);
    else if (r.data === null) setLoadError('That order could not be found.');
    else {
      setLoadError(null);
      setView(r.data);
    }
  }, [orderId]);
  useEffect(() => {
    if (initialView !== null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount: state is set when the answer arrives
    void load();
  }, [load, initialView]);

  const asks = view === null ? [] : view.lines.flatMap((l) => (Number(counts[l.orderItemId]) > 0 ? [{ orderItemId: l.orderItemId, quantity: Number(counts[l.orderItemId]) }] : []));
  const wanted = useDebouncedValue(asks.length === 0 ? '' : JSON.stringify({ asks }), 400);
  useEffect(() => {
    if (wanted === '') return;
    let live = true;
    void previewPartInvoiceAction(orderId, JSON.parse(wanted) as unknown).then((r) => {
      if (live) setPreview(r.ok ? { for: wanted, plan: r.data, error: null } : { for: wanted, plan: null, error: r.error });
    });
    return () => {
      live = false;
    };
  }, [wanted, orderId]);
  const shown = preview !== null && preview.for === wanted && wanted !== '' ? preview : null;

  const issue = async (rest: boolean) => {
    setBusy(true);
    setProblem(null);
    const r = await issuePartInvoiceAction(orderId, rest ? { rest: true } : { asks });
    setBusy(false);
    if (r.ok) {
      setCounts({});
      setPreview(null);
      onIssued(`Part invoice ${r.data.invoiceNumber} raised${r.data.finishesOrder ? ': the order is now invoiced in full' : ''}.`);
      await load();
    } else setProblem(r.error);
  };
  const download = async (billingId: string) => {
    const r = await partInvoicePdfAction(billingId);
    if (!r.ok) {
      setProblem(r.error);
      return;
    }
    const bytes = Uint8Array.from(atob(r.data.pdfBase64), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = r.data.filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (loadError !== null) return <Tell kind="error" title={loadError} />;
  if (view === null) return <p className="text-sm text-fg-muted" aria-busy="true">Loading the order…</p>;
  // Where the company has not switched invoicing in parts on, the order screen says nothing about it.
  if (!view.enabled && view.invoices.length === 0) return null;
  if (!view.canPart && !view.canRest && view.invoices.length === 0) {
    return view.reason === null ? null : <p className="text-sm text-fg-muted" data-testid="part-invoice-reason">{view.reason}</p>;
  }
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Invoice part of this order" data-testid="part-invoice-panel">
      <h3 className="text-sm font-bold text-fg-strong">Invoicing in parts</h3>
      {view.invoices.length === 0 ? null : (
        <ul className="space-y-1 text-sm" data-testid="part-invoices">
          {view.invoices.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="part-invoice">
              <span>Part {i.sequence}: <span className="font-semibold">{i.invoiceNumber}</span> · {money(currency, i.total)}{i.finishesOrder ? ' · finishes the order' : ''}</span>
              <span className="flex items-center gap-2"><Chip tone={i.kraStatus === 'transmitted' ? 'green' : 'gray'}>{i.kraStatus === 'transmitted' ? 'Signed' : 'Not signed yet'}</Chip><button type="button" className={buttonClass} aria-label={`Download part invoice ${i.invoiceNumber}`} onClick={() => void download(i.id)}>PDF</button></span>
            </li>
          ))}
        </ul>
      )}
      {view.reason === null ? null : <p className="text-sm text-fg-muted" data-testid="part-invoice-reason">{view.reason}</p>}
      {!view.canPart && !view.canRest ? null : (
        <>
          <div role="table" aria-label="Lines to invoice" className="overflow-hidden rounded-xl border border-line bg-surface" data-testid="part-lines">
            <div role="row" className="hidden grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_4rem_6.5rem_6.5rem] items-center gap-x-3 border-b border-line bg-surface-sunken/60 px-3 py-2 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase lg:grid">
              <span role="columnheader">Item</span>
              <span role="columnheader" className="text-right">Ordered</span>
              <span role="columnheader" className="text-right">Invoiced</span>
              <span role="columnheader" className="text-right">Left</span>
              <span role="columnheader">Unit</span>
              <span role="columnheader" className="text-right">Unit price</span>
              <span role="columnheader" className="text-right">Invoice now</span>
            </div>
            <div role="rowgroup" className="divide-y divide-line">
              {view.lines.map((l) => (
                <div key={l.orderItemId} role="row" className="grid grid-cols-2 items-center gap-x-3 gap-y-1 px-3 py-3 lg:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_4rem_6.5rem_6.5rem]" data-testid="part-line">
                  <span role="cell" className="col-span-2 min-w-0 font-semibold break-words text-fg-strong lg:col-span-1">{l.description}</span>
                  <span role="cell" className="text-sm tabular-nums text-fg-muted lg:text-right"><span className="text-xs lg:hidden">Ordered </span>{l.ordered}</span>
                  <span role="cell" className="text-sm tabular-nums text-fg-muted lg:text-right"><span className="text-xs lg:hidden">Invoiced </span>{l.invoiced}</span>
                  <span role="cell" className="text-sm tabular-nums text-fg-strong lg:text-right"><span className="text-xs lg:hidden">Left </span>{l.left}</span>
                  <span role="cell" className="text-sm text-fg-muted"><span className="text-xs lg:hidden">Unit </span>{l.unit}</span>
                  <span role="cell" className="text-sm tabular-nums text-fg-muted lg:text-right">{money(currency, l.unitPrice)}</span>
                  <span role="cell" className="col-span-2 lg:col-span-1 lg:text-right">
                    {view.canPart && l.left > 0 ? <input aria-label={`Quantity of ${l.description} to invoice`} type="number" inputMode="decimal" min={0} max={l.left} step="any" className={`${fieldClass} w-24`} value={counts[l.orderItemId] ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [l.orderItemId]: e.target.value }))} /> : null}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <PreviewLine shown={shown} currency={currency} />
          {problem === null ? null : <p role="alert" className="text-sm text-red-700" data-testid="part-problem">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            {view.canPart ? <button type="button" className={primaryClass} disabled={busy || asks.length === 0 || shown?.plan === null || shown === null} onClick={() => void issue(false)}>{busy ? 'Working…' : 'Invoice these quantities'}</button> : null}
            {view.canRest ? <button type="button" className={buttonClass} disabled={busy} onClick={() => void issue(true)}>Invoice what is left</button> : null}
          </div>
        </>
      )}
    </section>
  );
}
