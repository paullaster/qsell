'use client';

import { useEffect, useState } from 'react';
import { ShoppingCart, Zap } from 'lucide-react';
import type { PublicProduct, ShopUnit } from '@/types/index';
import { availableOf, clampCartQuantity, perUnitSuffix } from '@/lib/cart-quantity';
import { roomOfLine } from '@/lib/cart-lines';
import { limitsHint, startingQuantity } from '@/lib/quantity-limits';
import { unitLabel } from '@/lib/shop-units';
import { QuantityStepper } from '@/components/store/QuantityStepper';
import { useCartActions } from '@/components/store/cart/useCartActions';
import { useStore } from '@/components/store/StoreContext';
import { chooseShopUnit } from './chosen-unit';
import { BestBeforeChoice } from './BestBeforeChoice';
import type { ShopBatchChoice } from '@/server/domains/catalog/storefront-actions';

/** What may be bought on this page in the chosen unit, and the number the stepper starts at (the least that may be bought, else one). */
function roomAndStart(product: PublicProduct, unit: ShopUnit | undefined) {
  const room = roomOfLine([], unit === undefined ? { product, quantity: 1 } : { product, unit, quantity: 1 });
  const start = clampCartQuantity(startingQuantity(room.limits), room.decimals, room.available, room.limits);
  return { room, start: start === 0 ? 1 : start };
}

/** Choose how many (and, when the item is sold by the carton too, in what), then add to the cart or go straight to checkout. */
export function ProductPurchase({ product, initialUnitId }: { product: PublicProduct; initialUnitId?: string | undefined }) {
  const { money } = useStore();
  const available = availableOf(product);
  // Only a unit that stock can fill at least once is offered.
  const units = (product.shopUnits ?? []).filter((u) => roomAndStart(product, u).room.available >= 1);
  const [unit, setUnit] = useState<ShopUnit | undefined>(() => units.find((u) => u.id === initialUnitId));
  const [batch, setBatch] = useState<ShopBatchChoice | null>(null);
  const asked = batch === null ? undefined : { id: batch.id, expiresOn: batch.expiresOn };
  const { room: unitRoom, start } = roomAndStart(product, unit);
  // A date that has fewer than the item has in all can be bought only up to what it has.
  const room = batch === null ? unitRoom : { ...unitRoom, available: Math.min(unitRoom.available, Math.floor(batch.available / (unit?.qtyPerBase ?? 1) + 1e-9)) };
  const [quantity, setQuantity] = useState(start);
  const { addToCart, buyNow } = useCartActions();
  // The price at the top of the page follows the unit chosen here, and goes back to the item's own price when this panel goes.
  const productId = product.id;
  useEffect(() => {
    chooseShopUnit(productId, unit);
    return () => chooseShopUnit(productId, undefined);
  }, [productId, unit]);
  if (available <= 0) {
    return <p className="rounded-xl border border-line bg-surface p-4 text-sm font-medium text-fg-muted">This product is sold out right now. Please check back soon.</p>;
  }
  const choose = (next: ShopUnit | undefined) => {
    setUnit(next);
    setQuantity(roomAndStart(product, next).start);
  };
  const hint = unit === undefined ? limitsHint(room.limits, product.baseUnitName) : '';
  return (
    <div className="space-y-3">
      {units.length === 0 ? null : (
        <div role="radiogroup" aria-label="Buy it as" className="grid gap-2 min-[420px]:grid-cols-2">
          {[undefined, ...units].map((u) => {
            const chosen = u?.id === unit?.id;
            return (
              <button
                key={u?.id ?? 'single'}
                type="button"
                role="radio"
                aria-checked={chosen}
                data-unit={u?.code ?? 'single'}
                onClick={() => choose(u)}
                className={`min-h-12 cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors ${chosen ? 'border-indigo-500 bg-indigo-500/10' : 'border-line bg-surface hover:bg-hover'}`}
              >
                <span className="block text-sm font-semibold text-fg-strong">{u === undefined ? product.baseUnitName : unitLabel(u)}</span>
                <span className="block font-mono text-sm text-fg">{money((u === undefined ? product.price : u.price) ?? 0)}{u === undefined ? perUnitSuffix(product) : ''}</span>
              </button>
            );
          })}
        </div>
      )}
      {product.tracking === 'lot_expiry' ? <BestBeforeChoice productId={product.id} choice={batch} onChoice={(next) => { setBatch(next); setQuantity(1); }} /> : null}
      {unit === undefined || unit.price === null ? null : (
        <p className="text-sm text-fg-muted" data-testid="unit-words">
          {money(unit.price / unit.qtyPerBase)} per {product.baseUnitName.toLowerCase()}{unit.looseTotal === null ? '' : `. Saves ${money(unit.looseTotal - unit.price)} compared with buying ${String(unit.qtyPerBase)} separately.`}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-fg-muted">Quantity</span>
        <QuantityStepper
          key={unit?.id ?? 'single'}
          label={`quantity of ${unit === undefined ? product.name : `${product.name}, ${unitLabel(unit)}`}`}
          value={quantity}
          decimals={room.decimals}
          {...(unit === undefined ? { unitCode: product.baseUnitCode } : {})}
          available={room.available}
          limits={room.limits}
          onChange={setQuantity}
        />
      </div>
      {hint === '' ? null : <p className="text-xs text-fg-muted">{hint}</p>}
      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
        <button
          type="button"
          onClick={() => addToCart(product, quantity, unit, asked)}
          className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface-sunken px-4 py-2.5 text-sm font-semibold text-fg-strong transition-colors hover:bg-hover"
        >
          <ShoppingCart className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          Add to cart
        </button>
        <button
          type="button"
          onClick={() => buyNow(product, quantity, unit, asked)}
          className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 transition-all hover:bg-indigo-500"
        >
          <Zap className="h-4 w-4" aria-hidden="true" />
          Buy now
        </button>
      </div>
    </div>
  );
}
