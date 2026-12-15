'use client';

import { useCallback, useEffect, useState } from 'react';
import { orderInvoiceStateAction, raiseSalesInvoiceAction } from '@/server/domains/selling/sales-invoice-actions';
import type { OrderInvoiceState } from '@/server/domains/selling/domain/order-invoice-state';
import type { OrderBillingView } from '@/server/domains/selling/partial-billing-service';
import { Chip, buttonClass, primaryClass } from '@/components/ui/screen-kit';
import { PartInvoicePanel } from '@/components/admin/sales-invoices/PartInvoicePanel';

interface Read {
  state: OrderInvoiceState;
  orderNumber: string;
  canRaise: boolean;
  billing: OrderBillingView | null;
}

/**
 * The tax invoice of the order the person is looking at: made (with its number), ready to make (with the button for a person who may),
 * made in parts, or the reason it cannot be made yet. The server gives the same answer when the button is pressed, so what is said
 * here is what will happen. A person who may not see invoices is shown the plain reason the order screen already had.
 */
export function OrderInvoicePanel({ orderId, currency = 'KES', fallbackReason, onChanged }: { orderId: string; currency?: string; fallbackReason: string | null; onChanged: () => void }) {
  const [read, setRead] = useState<Read | 'unseen' | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await orderInvoiceStateAction(orderId);
    setRead(r.ok ? r.data : 'unseen');
  }, [orderId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount: state is set when the answer arrives
    void load();
  }, [load]);

  const raise = async () => {
    setBusy(true);
    setResult(null);
    const r = await raiseSalesInvoiceAction(orderId);
    setBusy(false);
    setAsking(false);
    if (r.ok) {
      setResult({ kind: 'ok', text: `Invoice ${r.data.invoiceNumber} raised for order ${r.data.orderNumber}.` });
      await load();
      onChanged();
    } else {
      setResult({ kind: 'error', text: r.error });
      await load();
    }
  };

  if (read === null) return <p className="text-sm text-fg-muted">Reading the invoice…</p>;
  if (read === 'unseen') {
    return fallbackReason === null ? null : <p className="text-sm text-fg-muted" data-testid="invoice-not-yet">{fallbackReason}</p>;
  }
  const { state } = read;
  return (
    <div className="space-y-2" data-testid="order-invoice-panel" data-state={state.state}>
      {state.state === 'issued' ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
          <Chip tone="green">Invoiced</Chip>
          <span>
            Tax invoice <span className="font-mono font-semibold text-fg-strong">{state.invoiceNumber}</span>
          </span>
        </p>
      ) : null}
      {state.state === 'in_parts' ? (
        <p className="text-sm text-fg-muted" data-testid="invoice-in-parts">
          {state.reason}
        </p>
      ) : null}
      {state.state === 'blocked' ? (
        <p className="text-sm text-fg-muted" data-testid="invoice-not-yet">
          {state.reason}
        </p>
      ) : null}
      {state.state === 'ready' && !read.canRaise ? <p className="text-sm text-fg-muted">This order can be invoiced. Raising an invoice needs the right to create sales invoices, which you do not have.</p> : null}
      {state.state === 'ready' && read.canRaise && !asking ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={primaryClass} onClick={() => setAsking(true)} disabled={busy}>
            Raise the invoice
          </button>
          <span className="text-sm text-fg-muted">The order has no invoice yet.</span>
        </div>
      ) : null}
      {state.state === 'ready' && read.canRaise && asking ? (
        <div role="group" aria-label={`Raise the invoice of order ${read.orderNumber}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-3">
          <p className="text-sm text-fg">The invoice takes its number now and is not edited afterwards. A credit note corrects it.</p>
          <button type="button" className={primaryClass} onClick={() => void raise()} disabled={busy}>
            {busy ? 'Raising…' : 'Raise invoice'}
          </button>
          <button type="button" className={buttonClass} onClick={() => setAsking(false)} disabled={busy}>
            Not now
          </button>
        </div>
      ) : null}
      {read.billing !== null && (state.state === 'ready' || state.state === 'in_parts') ? (
        <PartInvoicePanel
          key={`${orderId}-${state.state}`}
          orderId={orderId}
          currency={currency}
          initialView={read.billing}
          onIssued={(text) => {
            setResult({ kind: 'ok', text });
            void load();
            onChanged();
          }}
        />
      ) : null}
      {result === null ? null : (
        <p role={result.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${result.kind === 'error' ? 'text-red-700' : 'text-fg'}`}>
          {result.text}
        </p>
      )}
    </div>
  );
}
