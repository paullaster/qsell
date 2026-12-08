'use client';

import { useCallback, useEffect, useId, useState, type SyntheticEvent } from 'react';
import { removeUnitPriceLineAction, saveUnitPriceLineAction, unitPriceLinesAction } from '@/server/domains/pricing/actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import { EmptyState, Notice, buttonClass, cardClass, fieldClass, labelClass, primaryButtonClass, type Message } from '../approvals/shared';
import { breaksText, parseBreaks } from '@/lib/unit-price-lines';
import type { Choice } from '@/lib/payment-options';
import { ProductPick } from './PriceLinesPanel';

type Line = Extract<Awaited<ReturnType<typeof unitPriceLinesAction>>, { ok: true }>['data'][number];

function savedWords(done: { pending: true; message: string } | { pending: false; changed: boolean }): string {
  if (done.pending) return done.message;
  return done.changed ? 'The carton price is saved.' : 'That was already the price.';
}

const money = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/**
 * The price of one carton (or another unit of an item) in this list. A carton price here is for the carton itself, so a customer on this
 * list pays it however the piece price is set; quantity breaks count cartons. A change to a list in force may be held for approval,
 * as a piece price is.
 */
export function UnitPriceLinesPanel({ listId, editable, live, onChanged }: { listId: string; editable: boolean; live: boolean; onChanged: () => void }) {
  const uid = useId();
  const [rows, setRows] = useState<Line[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [product, setProduct] = useState<{ id: string; label: string } | null>(null);
  const [unit, setUnit] = useState<Choice | null>(null);
  const [price, setPrice] = useState('');
  const [breaks, setBreaks] = useState('');
  const [floor, setFloor] = useState('');
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await unitPriceLinesAction(listId);
    if (r.ok) {
      setRows(r.data);
      setProblem(null);
    } else setProblem(r.error);
  }, [listId]);
  useEffect(() => {
    let live = true;
    void unitPriceLinesAction(listId).then((r) => {
      if (!live) return;
      if (r.ok) setRows(r.data);
      else setProblem(r.error);
    });
    return () => {
      live = false;
    };
  }, [listId]);

  const reset = () => {
    setAdding(false);
    setProduct(null);
    setUnit(null);
    setPrice('');
    setBreaks('');
    setFloor('');
    setReason({ code: '', text: '' });
  };
  const edit = (line: Line) => {
    setAdding(true);
    setProduct({ id: line.productId, label: `${line.productName} (${line.sku})` });
    setUnit({ id: line.unitId, label: line.unitCode, meta: { qtyPerUnit: String(line.qtyPerBase ?? 12), code: line.unitCode } });
    setPrice(String(line.price));
    setBreaks(breaksText(line.tiers));
    setFloor(line.floorPrice === null ? '' : String(line.floorPrice));
  };

  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (product === null || unit === null) return;
    const parsed = parseBreaks(breaks);
    if ('error' in parsed) {
      setMessage({ kind: 'error', text: parsed.error });
      return;
    }
    setBusy(true);
    const r = await saveUnitPriceLineAction(listId, { productId: product.id, unitId: unit.id, price: Number(price), tiers: parsed.breaks, floorPrice: floor.trim() === '' ? null : Number(floor) }, reason);
    setBusy(false);
    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error });
      return;
    }
    setMessage({ kind: 'ok', text: savedWords(r.data) });
    reset();
    await load();
    onChanged();
  };
  const remove = async (line: Line) => {
    setBusy(true);
    const r = await removeUnitPriceLineAction(listId, line.productId, line.unitId, reason.code === '' ? { code: 'OTHER', text: 'Carton price removed from the list.' } : reason);
    setBusy(false);
    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error });
      return;
    }
    setMessage({ kind: 'ok', text: r.data.pending ? r.data.message : 'The carton price is removed.' });
    await load();
    onChanged();
  };

  return (
    <section aria-labelledby={`${uid}-h`} className={`${cardClass} space-y-3`} data-panel="unit-prices">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={`${uid}-h`} className="text-sm font-bold text-fg-strong">
            Carton prices
          </h3>
          <p className="text-xs text-fg-muted">The price of one carton, or another unit of an item, for customers on this list. Breaks count cartons.</p>
        </div>
        {editable && !adding ? (
          <button type="button" className={buttonClass} onClick={() => setAdding(true)}>
            Add a carton price
          </button>
        ) : null}
      </div>
      {live ? <p className="text-xs text-fg-muted">This list is in force. A change applies to the next sale, and may be held for approval first.</p> : null}
      <Notice message={message} />
      {problem === null ? null : <Notice message={{ kind: 'error', text: problem }} />}

      {adding ? (
        <form onSubmit={(e) => void save(e)} className="space-y-3 rounded-lg border border-line p-3" aria-label="Carton price">
          <ProductPick value={product?.label ?? ''} onPick={(p) => { setProduct({ id: p.id, label: `${p.name} (${p.sku})` }); setUnit(null); }} onClear={() => { setProduct(null); setUnit(null); }} />
          {product === null ? null : (
            <ChoicePicker key={product.id} label="Unit" source="product-units" filters={{ product: product.id }} choice={unit} onChoice={(c) => setUnit(c !== null && c.meta?.qtyPerUnit === '1' ? null : c)} placeholder="Choose the carton or pack" clearable={false} />
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${uid}-price`} className={labelClass}>
                Price of one
              </label>
              <input id={`${uid}-price`} type="number" min="0" step="0.01" className={fieldClass} value={price} onChange={(e) => setPrice(e.target.value)} required />
            </div>
            <div>
              <label htmlFor={`${uid}-breaks`} className={labelClass}>
                Breaks (optional)
              </label>
              <input id={`${uid}-breaks`} className={fieldClass} value={breaks} onChange={(e) => setBreaks(e.target.value)} placeholder="5: 1200, 10: 1150" autoComplete="off" />
            </div>
            <div>
              <label htmlFor={`${uid}-floor`} className={labelClass}>
                Floor price (optional)
              </label>
              <input id={`${uid}-floor`} type="number" min="0" step="0.01" className={fieldClass} value={floor} onChange={(e) => setFloor(e.target.value)} />
            </div>
          </div>
          <p className="text-xs text-fg-muted">A break is the number of cartons, a colon and the price of one carton from there on. 5: 1200 means five cartons or more cost 1,200 each.</p>
          <ReasonField value={reason} onChange={setReason} source="pricing-reasons" />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryButtonClass} disabled={busy || product === null || unit === null || price.trim() === '' || reason.code === ''}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className={buttonClass} onClick={reset}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {rows !== null && rows.length === 0 ? <EmptyState title="No carton prices on this list">A carton is priced as its pieces, or by the price set on the item.</EmptyState> : null}
      {rows !== null && rows.length > 0 ? (
        <ul className="divide-y divide-line" aria-label="Carton prices in this list">
          {rows.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-unit-line={`${l.sku}:${l.unitCode}`}>
              <div className="min-w-0">
                <p className="font-semibold text-fg-strong">
                  {l.productName} <span className="font-mono text-xs font-normal text-fg-muted">{l.sku}</span>
                </p>
                <p className="text-xs text-fg-muted">
                  One {l.unitCode}
                  {l.qtyPerBase === null ? '' : ` of ${String(l.qtyPerBase)}`}: {money(l.price)}
                  {l.tiers.length === 0 ? '' : `. From ${l.tiers.map((t) => `${String(t.fromQty)}: ${money(t.price)}`).join(', ')}`}
                  {l.floorPrice === null ? '' : `. Floor ${money(l.floorPrice)}`}
                </p>
              </div>
              {editable ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={buttonClass} disabled={busy} onClick={() => edit(l)}>
                    Change
                  </button>
                  <InlineConfirm label={`Remove the carton price of ${l.productName}`} action="Remove" confirm="Remove it" busy={busy} onConfirm={() => void remove(l)} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
