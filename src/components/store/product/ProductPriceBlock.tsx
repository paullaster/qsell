'use client';

import type { PublicProduct } from '@/types/index';
import { Price } from '@/components/store/Price';
import { useStore } from '@/components/store/StoreContext';
import { unitLabel } from '@/lib/shop-units';
import { useChosenShopUnit } from './chosen-unit';

/** The price at the top of a product page: the item's price, or the price of the unit the shopper has chosen to buy it in. */
export function ProductPriceBlock({ product }: { product: PublicProduct }) {
  const { money } = useStore();
  const unit = useChosenShopUnit(product.id);
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      {unit === undefined ? (
        <Price product={product} size="lg" />
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-2" data-testid="unit-price">
          <span className="font-mono text-2xl font-bold text-fg-strong">{money(unit.price ?? (product.price ?? 0) * unit.qtyPerBase)}</span>
          <span className="text-sm text-fg-muted">for {unitLabel(unit)}</span>
        </p>
      )}
    </div>
  );
}
