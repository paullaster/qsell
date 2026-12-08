'use client';

import Link from 'next/link';
import { use, useId, useState, type SyntheticEvent } from 'react';
import { BREAKS_WORDS, costWords, type UnitPriceRow, type UnitPricesView } from '@/lib/unit-prices';
import { setItemUnitPriceAction, setItemUnitShopOfferAction } from '@/server/domains/item-card/actions';
import { attempt, buttonClass, fieldClass, LoadFailed, Message, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Answer } from './boxes';

const kes = (n: number): string => n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the unit is priced at now, in words. */
function priceWords(row: UnitPriceRow, view: UnitPricesView): string {
  if (row.price !== null) return `Price set: ${kes(row.price)}.`;
  if (row.derivedPrice === null) return 'No price: the item has no price of its own.';
  return `Priced as ${String(row.qtyPerBase)} ${view.baseUnit.code}: ${kes(row.derivedPrice)}.`;
}

function Row({ row, view, productId, canSet, canEdit, onView }: { row: UnitPriceRow; view: UnitPricesView; productId: string; canSet: boolean; canEdit: boolean; onView: (v: UnitPricesView) => void }) {
  const uid = useId();
  const [text, setText] = useState(row.price === null ? '' : String(row.price));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const save = async (value: string) => {
    setBusy(true);
    const res = await attempt(setItemUnitPriceAction(productId, row.unitId, value));
    setBusy(false);
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Saved.' });
      const mine = res.data.units.find((u) => u.unitId === row.unitId);
      setText(mine?.price === null || mine === undefined ? '' : String(mine.price));
      onView(res.data);
    } else {
      setNotice({ kind: 'error', text: res.error });
    }
  };
  const [sold, setSold] = useState(row.onWebShop);
  // The box shows the choice at once and goes back to what the server holds when the server refuses.
  const offer = async (on: boolean) => {
    setSold(on);
    setBusy(true);
    const res = await attempt(setItemUnitShopOfferAction(productId, row.unitId, on));
    setBusy(false);
    if (res.ok) {
      setNotice(null);
      onView(res.data);
    } else {
      setSold(!on);
      setNotice({ kind: 'error', text: res.error });
    }
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    void save(text);
  };
  const below = costWords(row.price, row.qtyPerBase, view.baseCost);
  return (
    <li className="space-y-2 py-3" data-unit={row.code}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-fg-strong">
          {row.name} <span className="font-mono text-xs font-normal text-fg-muted">{row.code}</span>
        </p>
        <p className="text-xs text-fg-muted">
          Holds {String(row.qtyPerBase)} {view.baseUnit.code}
        </p>
      </div>
      <p className="text-sm text-fg">
        {priceWords(row, view)}
      </p>
      {below === null ? null : <p className="text-xs text-amber-700">{below}</p>}
      <label className="flex items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={sold} disabled={!canEdit || busy} onChange={(e) => void offer(e.target.checked)} />
        Sold on the web shop
      </label>
      {canSet ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2" aria-label={`Price of one ${row.name}`}>
          <div>
            <label htmlFor={`${uid}-price`} className="mb-1 block text-xs font-semibold text-fg">
              Price of one {row.code}
            </label>
            <input id={`${uid}-price`} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder={row.derivedPrice === null ? 'Not set' : kes(row.derivedPrice)} className={`${fieldClass} w-40`} autoComplete="off" />
          </div>
          <button type="submit" className={primaryClass} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          {row.price === null ? null : (
            <button type="button" className={buttonClass} disabled={busy} onClick={() => void save('')}>
              Price as pieces
            </button>
          )}
          <Message notice={notice} />
        </form>
      ) : null}
    </li>
  );
}

/**
 * The prices of the item's units. A unit with a price set is sold at that price; one without is priced as its pieces. The company's
 * choice about how price lists meet a unit's own price is named at the foot, with where to change it.
 */
export function UnitPricesBox({ productId, answer, canSet, canEdit, canChooseBreaks }: { productId: string; answer: Answer<UnitPricesView>; canSet: boolean; canEdit: boolean; canChooseBreaks: boolean }) {
  const first = use(answer);
  const [view, setView] = useState<UnitPricesView | null>(first.ok ? first.data : null);
  if (!first.ok || view === null) return <LoadFailed error={first.ok ? 'Could not load.' : first.error} />;
  if (view.units.length === 0) {
    return <p className="text-sm text-fg-muted">This item is sold in {view.baseUnit.name.toLowerCase()} only. Give it another unit, such as a carton, in its edit window to price that unit.</p>;
  }
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-line" aria-label="Prices of the units of this item">
        {view.units.map((u) => (
          <Row key={`${u.unitId}-${String(u.price)}`} row={u} view={view} productId={productId} canSet={canSet} canEdit={canEdit} onView={setView} />
        ))}
      </ul>
      <p className="text-xs text-fg-muted">
        Price lists: {BREAKS_WORDS[view.breaks].toLowerCase()}.{' '}
        {canChooseBreaks ? (
          <Link href="/admin/pricing/unit-prices" className="underline">
            Change how
          </Link>
        ) : null}
      </p>
    </div>
  );
}
