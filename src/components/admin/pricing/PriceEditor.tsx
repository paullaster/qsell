'use client';

import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { priceItemFactsAction, savePriceLinesAction, saveUnitPriceLineAction, type PriceItemFacts } from '@/server/domains/pricing/actions';
import { ReasonField, type ReasonValue } from '../settings/numbering/ReasonField';
import { Notice, buttonClass, fieldClass, labelClass, primaryButtonClass, type Message } from '../approvals/shared';
import { useBusinessTimeZone } from '@/components/business-time';
import { fromLocalInput } from './PriceListForm';
import { ProductPick } from './PriceLinesPanel';

const MONEY = /^\d{1,12}(\.\d{1,4})?$/;
const QTY = /^\d{1,9}(\.\d{1,3})?$/;
const number = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

interface Row {
  key: number;
  fromQty: string;
  price: string;
}

export interface EditorStart {
  productId: string;
  productLabel: string;
  /** The unit being changed; empty for the item's own unit. */
  unitId: string;
}

/** A price field that says what it is in: the currency in front, the unit after. */
function MoneyField({ id, label, value, onChange, currency, per, required = false, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; currency: string; per: string; required?: boolean; hint?: string }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <div className="flex min-h-10 items-stretch overflow-hidden rounded-lg border border-line bg-surface focus-within:border-indigo-500">
        <span className="flex items-center border-r border-line bg-surface-sunken px-2.5 text-xs font-semibold text-fg-muted">{currency}</span>
        <input id={id} inputMode="decimal" autoComplete="off" className="min-w-0 flex-1 bg-transparent px-3 py-2 text-right font-mono text-sm tabular-nums text-fg-strong focus:outline-none" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} required={required} aria-invalid={value !== '' && !MONEY.test(value)} />
        <span className="flex items-center border-l border-line bg-surface-sunken px-2.5 text-xs text-fg-muted">per {per}</span>
      </div>
      {hint === undefined ? null : <p className="mt-1 text-xs text-fg-muted">{hint}</p>}
    </div>
  );
}

/**
 * One place to set a price in a list, in words that leave nothing to guess: which item, which of its units, in which currency, with or
 * without tax, against what standard price, and what a break or a floor means for that unit.
 */
export function PriceEditor({
  listId,
  currency,
  taxInclusive,
  quantityMode,
  live,
  start,
  onSaved,
  onCancel,
}: {
  listId: string;
  currency: string;
  taxInclusive: boolean;
  quantityMode: 'all_units' | 'incremental';
  live: boolean;
  start?: EditorStart;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const timeZone = useBusinessTimeZone();
  const [product, setProduct] = useState<{ id: string; label: string } | null>(start === undefined ? null : { id: start.productId, label: start.productLabel });
  const [facts, setFacts] = useState<PriceItemFacts | null>(null);
  const [unitId, setUnitId] = useState(start?.unitId ?? '');
  const [price, setPrice] = useState('');
  const [floor, setFloor] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const nextKey = useRef(1);
  const newRow = (fromQty: string, price: string): Row => ({ key: nextKey.current++, fromQty, price });
  const [startsAt, setStartsAt] = useState('');
  const [lockedUntil, setLockedUntil] = useState('');
  const [reason, setReason] = useState<ReasonValue>({ code: '', text: '' });
  const [message, setMessage] = useState<Message>(null);
  const [overrideLock, setOverrideLock] = useState(false);
  const [lockedBefore, setLockedBefore] = useState(false);
  const [busy, setBusy] = useState(false);

  const unit = facts?.units.find((u) => u.unitId === unitId) ?? null;
  const fill = (f: PriceItemFacts, id: string) => {
    const line = f.units.find((x) => x.unitId === id)?.line ?? null;
    setPrice(line === null ? '' : String(line.price));
    setFloor(line?.floorPrice == null ? '' : String(line.floorPrice));
    setRows((line?.tiers ?? []).map((t) => newRow(String(t.fromQty), String(t.price))));
    setLockedUntil(line?.lockedUntil == null ? '' : line.lockedUntil.slice(0, 10));
    setStartsAt('');
  };

  useEffect(() => {
    if (product === null) return;
    let current = true;
    void priceItemFactsAction(listId, product.id).then((r) => {
      if (!current) return;
      if (!r.ok) {
        setMessage({ kind: 'error', text: r.error });
        return;
      }
      setFacts(r.data);
      fill(r.data, start?.productId === product.id ? start.unitId : unitId);
    });
    return () => {
      current = false;
    };
    // The facts are read once per chosen item; the unit chosen later only picks among them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listId, product?.id]);

  const per = unit?.code ?? '';
  const baseCode = facts?.baseUnit.code ?? '';
  const typed = MONEY.test(price) ? Number(price) : null;
  const standard = unit?.standardPrice ?? null;
  const diff = typed !== null && standard !== null && standard > 0 ? ((typed - standard) / standard) * 100 : null;
  const side = diff !== null && diff < 0 ? 'below' : 'above';
  const perPiece = typed !== null && unit !== null && unit.perBase !== 1 ? typed / unit.perBase : null;

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setMessage(null);
    if (product === null || unit === null) return;
    if (typed === null) {
      setMessage({ kind: 'error', text: `Type the price of one ${per} as a number, like 1250 or 99.50.` });
      return;
    }
    if (floor !== '' && !MONEY.test(floor)) {
      setMessage({ kind: 'error', text: `The floor price is a number, like 900 or 99.50.` });
      return;
    }
    const tiers: { fromQty: number; price: number }[] = [];
    for (const [i, r] of rows.entries()) {
      if (r.fromQty === '' && r.price === '') continue;
      if (!QTY.test(r.fromQty) || !MONEY.test(r.price)) {
        setMessage({ kind: 'error', text: `Break ${String(i + 1)} needs a quantity and a price, both as numbers.` });
        return;
      }
      tiers.push({ fromQty: Number(r.fromQty), price: Number(r.price) });
    }
    if (reason.code === '') {
      setMessage({ kind: 'error', text: 'Choose a reason for this change before saving.' });
      return;
    }
    setBusy(true);
    const floorPrice = floor === '' ? null : Number(floor);
    let text = '';
    let problem: { error: string; code?: string } | null = null;
    if (unit.unitId === '') {
      const r = await savePriceLinesAction(listId, [{ productId: product.id, price: typed, floorPrice, lockedUntil: lockedUntil === '' ? null : new Date(lockedUntil).toISOString(), tiers }], reason, { validFrom: fromLocalInput(startsAt, timeZone), overrideLock });
      if (!r.ok) problem = r;
      else if (r.data.pending) text = r.data.message;
      else if (r.data.unchanged > 0) text = 'That price was already set; nothing changed.';
      else text = r.data.replaced > 0 ? 'Price changed. The old price is kept in its history.' : 'Price added.';
    } else {
      const r = await saveUnitPriceLineAction(listId, { productId: product.id, unitId: unit.unitId, price: typed, tiers, floorPrice }, reason);
      if (!r.ok) problem = r;
      else if (r.data.pending) text = r.data.message;
      else text = r.data.changed ? `The price of one ${unit.code} is saved.` : 'That was already the price.';
    }
    setBusy(false);
    if (problem !== null) {
      if (problem.code === 'LOCKED') setLockedBefore(true);
      setMessage({ kind: 'error', text: problem.error });
      return;
    }
    onSaved(text);
  };

  const panel = 'space-y-3 rounded-xl border border-line bg-surface p-4';
  const title = 'text-sm font-bold text-fg-strong';
  const hint = 'mt-1 text-xs text-fg-muted';

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4 rounded-2xl border border-indigo-500/30 bg-surface-raised p-4" aria-label="Set a price">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-base font-bold text-fg-strong">Set a price</h4>
        <p className="text-xs text-fg-muted">
          In <strong className="text-fg">{currency}</strong>, prices {taxInclusive ? 'include' : 'exclude'} tax. These are set for the whole list.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={panel} aria-label="Item and unit">
          <h5 className={title}>1. The item and its unit</h5>
          <ProductPick
            value={product?.label ?? ''}
            onPick={(p) => {
              setFacts(null);
              setUnitId('');
              setProduct({ id: p.id, label: `${p.name} (${p.sku})` });
            }}
            onClear={() => {
              setProduct(null);
              setFacts(null);
              setUnitId('');
              setPrice('');
              setFloor('');
              setRows([]);
            }}
            {...(start === undefined ? {} : { disabled: true })}
          />
          {product !== null && facts === null ? <p className="text-xs text-fg-muted">Reading the item…</p> : null}
          {facts === null ? null : (
            <fieldset className="space-y-2">
              <legend className={labelClass}>This price is for one</legend>
              {facts.units.map((u) => (
                <label key={u.unitId === '' ? 'own' : u.unitId} className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border p-3 focus-within:outline-2 focus-within:outline-indigo-500 ${u.unitId === unitId ? 'border-indigo-500 bg-indigo-500/5' : 'border-line hover:bg-hover'} ${start === undefined ? '' : 'pointer-events-none opacity-70'}`}>
                  <input
                    type="radio"
                    name={`${uid}-unit`}
                    className="mt-1 size-4"
                    checked={u.unitId === unitId}
                    disabled={start !== undefined}
                    onChange={() => {
                      setUnitId(u.unitId);
                      fill(facts, u.unitId);
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-fg-strong">
                      {u.name} <span className="font-mono text-xs font-normal text-fg-muted">{u.code}</span>
                    </span>
                    <span className="block text-xs text-fg-muted">
                      {u.perBase === 1 ? 'The item’s own unit' : `Holds ${String(u.perBase)} ${facts.baseUnit.code}`}
                      {u.standardPrice === null ? ' · no standard price' : ` · standard ${currency} ${number(u.standardPrice)}${u.standardIsSet || u.perBase === 1 ? '' : ' (worked out)'}`}
                    </span>
                    {u.line === null ? null : <span className="block text-xs font-medium text-emerald-700">In this list at {currency} {number(u.line.price)}</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </section>

        <section className={panel} aria-label="Price and floor">
          <h5 className={title}>2. The price</h5>
          {unit === null ? (
            <p className="text-sm text-fg-muted">Choose the item first, then the unit it is priced in.</p>
          ) : (
            <>
              <MoneyField id={`${uid}-price`} label={`Price of one ${unit.name}`} value={price} onChange={setPrice} currency={currency} per={per} required />
              <div className="space-y-1 text-xs" aria-live="polite">
                {standard === null ? <p className="text-fg-muted">This item has no standard price to compare with.</p> : <p className="text-fg-muted">Standard price: {currency} {number(standard)} per {per}</p>}
                {diff === null ? null : (
                  <p className={diff < 0 ? 'font-medium text-amber-700' : 'font-medium text-emerald-700'}>
                    {Math.abs(diff).toFixed(1)}% {side} the standard price
                  </p>
                )}
                {perPiece === null ? null : (
                  <p className="text-fg-muted">
                    That is {currency} {number(perPiece)} per {baseCode}
                  </p>
                )}
                <p className="text-fg-muted">{taxInclusive ? 'The price includes tax.' : 'The price is before tax.'}</p>
              </div>
              <MoneyField id={`${uid}-floor`} label="Floor price (optional)" value={floor} onChange={setFloor} currency={currency} per={per} hint={`The lowest price one ${per} may be sold at. A sale below it needs someone allowed to override.`} />
            </>
          )}
        </section>

        <section className={panel} aria-label="Breaks and dates">
          <h5 className={title}>3. Breaks and dates</h5>
          {unit === null ? (
            <p className="text-sm text-fg-muted">Breaks and dates follow once the unit is chosen.</p>
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className={labelClass}>Quantity breaks</legend>
                <p className="text-xs text-fg-muted">
                  Counted in {unit.name} ({per}). {quantityMode === 'all_units' ? `From the quantity given, every ${per} costs the break price.` : `Only the ${per} from the quantity given up cost the break price.`}
                </p>
                {rows.map((r, i) => (
                  <div key={r.key} className="flex flex-wrap items-end gap-2">
                    <div className="w-24 shrink-0">
                      <label htmlFor={`${uid}-bq${String(i)}`} className="mb-1 block text-[11px] text-fg-muted">
                        From ({per})
                      </label>
                      <input id={`${uid}-bq${String(i)}`} inputMode="decimal" className={`${fieldClass} text-right font-mono tabular-nums`} value={r.fromQty} onChange={(e) => setRows((all) => all.map((x, j) => (j === i ? { ...x, fromQty: e.target.value.replace(/[^\d.]/g, '') } : x)))} autoComplete="off" />
                    </div>
                    <div className="min-w-32 flex-1">
                      <label htmlFor={`${uid}-bp${String(i)}`} className="mb-1 block text-[11px] text-fg-muted">
                        {currency} per {per}
                      </label>
                      <input id={`${uid}-bp${String(i)}`} inputMode="decimal" className={`${fieldClass} text-right font-mono tabular-nums`} value={r.price} onChange={(e) => setRows((all) => all.map((x, j) => (j === i ? { ...x, price: e.target.value.replace(/[^\d.]/g, '') } : x)))} autoComplete="off" />
                    </div>
                    <button type="button" className={`${buttonClass} shrink-0`} onClick={() => setRows((all) => all.filter((_, j) => j !== i))} aria-label={`Remove break ${String(i + 1)}`}>
                      Remove
                    </button>
                  </div>
                ))}
                <button type="button" className={buttonClass} onClick={() => setRows((all) => [...all, newRow('', '')])}>
                  Add a quantity break
                </button>
              </fieldset>
              {unit.unitId === '' ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor={`${uid}-starts`} className={labelClass}>
                      Starts
                    </label>
                    <input id={`${uid}-starts`} type="datetime-local" className={fieldClass} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
                    <p className={hint}>Business time. Empty means now.</p>
                  </div>
                  <div>
                    <label htmlFor={`${uid}-lock`} className={labelClass}>
                      Keep it fixed until
                    </label>
                    <input id={`${uid}-lock`} type="date" className={fieldClass} value={lockedUntil} onChange={(e) => setLockedUntil(e.target.value)} />
                    <p className={hint}>Optional. Until then the price cannot be changed by accident.</p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-fg-muted">The price of a {unit.name.toLowerCase()} starts when it is saved.</p>
              )}
            </>
          )}
        </section>
      </div>

      <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
        {live ? <p className="text-xs text-fg-muted">This list is in force. The change applies to the next sale and may be held for approval first.</p> : null}
        <ReasonField
          value={reason}
          onChange={(next) => {
            setReason(next);
            setMessage(null);
          }}
          source="pricing-reasons"
        />
        {lockedBefore ? (
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs text-fg">
            <input type="checkbox" className="size-4" checked={overrideLock} onChange={(e) => setOverrideLock(e.target.checked)} />
            Replace the price that is fixed (recorded in the history)
          </label>
        ) : null}
        <Notice message={message} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={primaryButtonClass} disabled={busy || unit === null}>
            {busy ? 'Saving…' : 'Save price'}
          </button>
          <button type="button" className={buttonClass} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}
