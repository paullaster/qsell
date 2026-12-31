'use client';

import { Tell } from '@/components/feedback/Tell';
import { useState } from 'react';
import { Check, Minus, PauseCircle, Pencil, Plus, RotateCcw, ShoppingCart, Trash2, UserRound } from 'lucide-react';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';
import { DiscountEditor } from './DiscountEditor';
import { unitWords } from '@/lib/till/units';
import { eachShown, totalShown, unitCount, type Cart, type LineDiscount } from '@/lib/till/cart';
import { useMoney } from '@/components/company-currency';

export interface Priced {
  total: number;
  tax: number;
  lines: { productId: string; quantity: number; unitPrice: number; lineTotal: number; unit?: { code: string; count: number; unitPrice: number } }[];
}

/** The right side of the till: the sale as it stands, line by line, with the total the server worked out and the Pay button. */
export function CartPane({
  cart,
  priced,
  pricing,
  customer,
  heldCount,
  busy,
  onStep,
  onUnit,
  onLot,
  onQuantity,
  canPrice,
  onPrice,
  canDiscount,
  onDiscount,
  onRemove,
  onCustomer,
  onHold,
  onHeld,
  onClear,
  onPay,
}: {
  cart: Cart;
  priced: Priced | null;
  pricing: string | null;
  customer: Choice | null;
  heldCount: number;
  busy: boolean;
  onStep: (key: string, step: 1 | -1) => void;
  onUnit: (key: string, unitId: string | null) => void;
  /** Asks for a batch of an item followed by batch, or lets the rules choose. Left out where the till cannot ask the server (no signal). */
  onLot?: (key: string, lot: { id: string; code: string } | null) => void;
  onQuantity: (key: string, quantity: number) => void;
  /** The person may change an item's price while selling. */
  canPrice: boolean;
  onPrice: (key: string, price: number | null) => void;
  /** The person may offer a discount where they sell (the permission and the company's setting for their branch). */
  canDiscount: boolean;
  onDiscount: (key: string, discount: LineDiscount | null) => void;
  onRemove: (key: string) => void;
  onCustomer: (choice: Choice | null) => void;
  onHold: () => void;
  onHeld: () => void;
  onClear: () => void;
  onPay: () => void;
}) {
  const kes = useMoney();
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  const [editingPrice, setEditingPrice] = useState<{ key: string; draft: string } | null>(null);
  const finishPrice = (key: string, draft: string) => {
    const n = Number(draft);
    if (draft.trim() !== '' && Number.isFinite(n) && n > 0) onPrice(key, n);
    setEditingPrice(null);
  };
  const used = new Set<number>();
  // The server counts a carton line in the item's base unit (12 pieces for a carton of 12) and says what one carton came to; the cart counts cartons.
  const priceOf = (productId: string, quantity: number, size = 1): { unit: number; line: number } | null => {
    const at = priced?.lines.findIndex((l, n) => !used.has(n) && l.productId === productId && Math.abs(l.quantity - quantity * size) < 1e-6) ?? -1;
    const hit = at < 0 ? undefined : priced?.lines[at];
    if (hit === undefined) return null;
    used.add(at);
    return { unit: hit.unit?.unitPrice ?? hit.unitPrice, line: hit.lineTotal };
  };
  const priceCell = (l: Cart[number], unit: number | null) => {
    const p = { unit };
    if (editingPrice?.key === l.key) {
      return (
        <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); finishPrice(l.key, editingPrice.draft); }}>
                        <input aria-label={`New price of one ${l.name}`} data-testid="price-input" type="number" inputMode="decimal" min={0} step="0.01" autoFocus className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-right font-mono text-sm font-bold text-fg-strong focus:outline-2 focus:outline-indigo-500" value={editingPrice.draft} onChange={(e) => setEditingPrice({ key: l.key, draft: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditingPrice(null); } }} />
                        <button type="submit" aria-label="Use this price" data-testid="price-apply" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"><Check className="size-4" aria-hidden /></button>
                      </form>
      );
    }
    if (canPrice) {
      return (
        <button type="button" className={`inline-flex min-h-10 min-w-0 flex-1 items-center gap-1 truncate rounded-lg px-2 text-left text-xs hover:bg-hover ${l.price === undefined ? 'text-fg-muted' : 'font-semibold text-amber-700'}`} title="Change the price of one" data-testid="price-edit" onClick={() => setEditingPrice({ key: l.key, draft: String(l.price ?? p.unit ?? l.listPrice ?? '') })}>
                        <Pencil className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{eachShown(p.unit ?? null, l.listPrice, kes, l.unit?.code)}{l.price === undefined ? '' : ' · price changed'}</span>
                      </button>
      );
    }
    return <p className="min-w-0 flex-1 truncate text-xs text-fg-muted">{eachShown(p.unit ?? null, l.listPrice, kes, l.unit?.code)}</p>;
  };
  const empty = cart.length === 0;
  const canPay = !busy && priced !== null && !empty;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="till-cart">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-fg-strong"><ShoppingCart className="size-5" aria-hidden />Sale{empty ? '' : <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs text-white" data-testid="till-count">{unitCount(cart)}</span>}</h2>
        <div className="flex items-center gap-1">
          <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-fg hover:bg-hover disabled:opacity-40" disabled={empty || busy} onClick={onHold} title="Put this sale aside (F8)"><PauseCircle className="size-5" aria-hidden />Hold</button>
          <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-fg hover:bg-hover" onClick={onHeld} title="Sales on hold (F6)" data-testid="till-held-button">On hold{heldCount > 0 ? <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs text-white">{heldCount}</span> : null}</button>
        </div>
      </div>

      <div className="border-b border-line px-4 py-2">
        {choosingCustomer || customer !== null ? (
          <ChoicePicker label="Customer (leave empty for a walk-in)" source="cash-sale-customers" choice={customer} onChoice={(c) => { onCustomer(c); if (c === null) setChoosingCustomer(false); }} placeholder="Search a customer…" />
        ) : (
          <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg px-1 text-sm font-semibold text-indigo-700 hover:underline" onClick={() => setChoosingCustomer(true)} data-testid="till-add-customer"><UserRound className="size-5" aria-hidden />Walk-in customer · add a customer</button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {empty ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 text-center text-fg-muted" data-testid="sale-empty">
            <ShoppingCart className="size-10 opacity-40" aria-hidden />
            <p className="text-sm font-semibold">The sale is empty</p>
            <p className="text-xs">Tap a product, or scan a code, to start.</p>
          </div>
        ) : (
          <ul className="divide-y divide-line" data-testid="sale-lines">
            {cart.map((l) => {
              const p = priceOf(l.productId, l.quantity, l.unit?.size);
              const line = p?.line ?? (l.listPrice === null ? null : l.listPrice * l.quantity);
              return (
                <li key={l.key} className="space-y-1.5 px-2 py-2.5" data-testid="sale-line">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 text-sm font-semibold break-words text-fg-strong">{l.name}{l.unit === undefined ? '' : <span className="font-normal text-fg-muted"> · {l.unit.code} of {String(l.unit.size)}</span>}</p>
                    <p className={`shrink-0 font-mono text-sm font-bold ${p === null ? 'text-fg-muted' : 'text-fg-strong'}`} data-testid="line-total">{line === null ? '—' : kes(line)}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-lg border border-line">
                      <button type="button" aria-label={`One less ${l.name}`} className="inline-flex size-10 items-center justify-center rounded-l-lg hover:bg-hover" onClick={() => onStep(l.key, -1)}><Minus className="size-4" aria-hidden /></button>
                      <input aria-label={`Quantity of ${l.name}`} type="number" inputMode="decimal" min={0} step="any" className="h-10 w-14 border-x border-line bg-surface text-center text-sm font-bold text-fg-strong focus:outline-none" value={l.quantity} onChange={(e) => onQuantity(l.key, Number(e.target.value))} />
                      <button type="button" aria-label={`One more ${l.name}`} className="inline-flex size-10 items-center justify-center rounded-r-lg hover:bg-hover" onClick={() => onStep(l.key, 1)}><Plus className="size-4" aria-hidden /></button>
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-fg-muted" data-testid="line-unit-code">{l.unit?.code ?? l.unitCode ?? ''}</span>
                    {priceCell(l, p?.unit ?? null)}
                    {l.price === undefined || editingPrice?.key === l.key ? null : <button type="button" className="inline-flex size-10 items-center justify-center rounded-lg text-fg-muted hover:bg-hover" aria-label={`Back to the list price of ${l.name}`} title="Back to the list price" data-testid="price-reset" onClick={() => onPrice(l.key, null)}><RotateCcw className="size-4" aria-hidden /></button>}
                    <button type="button" className="inline-flex size-10 items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-red-700" aria-label={`Remove ${l.name}`} onClick={() => onRemove(l.key)}><Trash2 className="size-4" aria-hidden /></button>
                  </div>
                  {l.choices === undefined ? null : (
                    <div role="group" aria-label={`Unit of ${l.name}`} className="flex flex-wrap gap-1.5" data-testid="line-units">
                      {[{ id: null, label: l.choices.baseCode ?? 'Each' }, ...l.choices.units.map((u) => ({ id: u.id, label: unitWords(u) }))].map((u) => (
                        <button key={u.id ?? 'base'} type="button" aria-pressed={(l.unit?.id ?? null) === u.id} onClick={() => onUnit(l.key, u.id)} className={`min-h-10 cursor-pointer rounded-full border px-3 text-xs font-semibold ${(l.unit?.id ?? null) === u.id ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-line bg-surface text-fg hover:bg-hover'}`}>
                          {u.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {l.tracksBatches === true && onLot !== undefined ? (
                    <div className="max-w-xs" data-testid="line-batch-picker">
                      <ChoicePicker label={`Batch of ${l.name}`} source="stock-sale-batches" filters={{ product: l.productId }} choice={l.lot === undefined ? null : { id: l.lot.id, label: l.lot.code }} onChoice={(c) => onLot(l.key, c === null ? null : { id: c.id, code: c.label })} placeholder="Soonest expiry first" />
                    </div>
                  ) : null}
                  {canDiscount && l.package === undefined ? <DiscountEditor name={l.name} discount={l.discount} onChange={(next) => onDiscount(l.key, next)} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t border-line bg-surface px-4 py-3" aria-live="polite">
        {priced === null ? null : <p className="flex justify-between text-xs text-fg-muted"><span>of which tax</span><span className="font-mono">{kes(priced.tax)}</span></p>}
        <p className="flex items-baseline justify-between gap-3"><span className="text-sm font-semibold text-fg">Total</span><span className="font-mono text-3xl font-bold text-fg-strong" data-testid="sale-total">{totalShown(priced?.total ?? null, cart, kes)}</span></p>
        {pricing === null ? null : <Tell kind="error" title={pricing} testId="sale-pricing-problem" />}
        <div className="flex gap-2">
          <button type="button" className="inline-flex min-h-14 flex-1 cursor-pointer items-center justify-center rounded-xl bg-emerald-600 px-4 text-lg font-bold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50" disabled={!canPay} onClick={onPay} data-testid="till-pay">Pay{priced === null ? '' : ` ${kes(priced.total)}`}<span className="ml-2 hidden text-xs font-medium opacity-80 sm:inline">F4</span></button>
          {empty ? null : <button type="button" className="inline-flex min-h-14 cursor-pointer items-center justify-center rounded-xl border border-line px-4 text-sm font-semibold text-fg hover:bg-hover disabled:opacity-50" disabled={busy} onClick={onClear} data-testid="till-clear">Clear</button>}
        </div>
      </div>
    </div>
  );
}
