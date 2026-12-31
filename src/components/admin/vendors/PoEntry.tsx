'use client';

import { Tell } from '@/components/feedback/Tell';
import { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, Plus } from 'lucide-react';
import { poCatalogueAction } from '@/server/domains/vendors/po-actions';
import { CataloguePicker } from '@/components/admin/quote-layout/CataloguePicker';
import { QuickAdd } from '@/components/admin/quote-layout/QuickAdd';
import { buttonClass } from '@/components/ui/screen-kit';
import { buildCatalogueIndex, type CatalogueProduct } from '@/lib/catalogue-entry';
import type { CatalogueEntry } from '@/lib/quote-layout';

export type PoEntries = { entry: Omit<CatalogueEntry, 'sectionId'>; product: CatalogueProduct }[];

/**
 * Where lines are put on a purchase order, the way they are on a quote: type a name or a code and press Enter, browse the whole catalogue with
 * a unit and a price for each item, or add a line that is not a stock item. The catalogue is read once when the screen opens.
 */
export function PoEntry({
  currency,
  held,
  onEntries,
  onFreeLine,
}: {
  currency: string;
  held: (productId: string) => number | null;
  onEntries: (batch: PoEntries) => void;
  onFreeLine: () => void;
}) {
  const [products, setProducts] = useState<CatalogueProduct[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  useEffect(() => {
    let live = true;
    void poCatalogueAction().then((r) => {
      if (!live) return;
      if (r.ok) setProducts(r.data.products);
      else setFailed(r.error);
    });
    return () => {
      live = false;
    };
  }, []);
  const index = useMemo(() => buildCatalogueIndex(products ?? []), [products]);
  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const take = (entries: Omit<CatalogueEntry, 'sectionId'>[]) => {
    const batch: PoEntries = [];
    for (const entry of entries) {
      const product = byId.get(entry.productId);
      if (product !== undefined) batch.push({ entry, product });
    }
    if (batch.length > 0) onEntries(batch);
  };
  return (
    <div
      className="overflow-hidden rounded-xl border border-line bg-surface"
      data-testid="po-entry"
    >
      {failed === null ? (
        <QuickAdd
          index={index}
          currency={currency}
          destination="this order"
          countHere={() => 0}
          quantityHere={held}
          withUnits
          allowPrice
          allowDiscount={false}
          onAdd={(entry) => take([entry])}
        />
      ) : (
        <Tell kind="error" title={failed} />
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-sunken p-3">
        <button
          type="button"
          className={`${buttonClass} gap-1.5`}
          onClick={() => setBrowsing(true)}
          disabled={products === null}
        >
          <LayoutGrid className="size-4" aria-hidden />
          Browse catalogue
        </button>
        <button type="button" className={`${buttonClass} gap-1.5`} onClick={onFreeLine}>
          <Plus className="size-4" aria-hidden />
          Add a line that is not a stock item
        </button>
        {products === null && failed === null ? (
          <p className="text-xs text-fg-muted" aria-busy="true">
            Loading the catalogue…
          </p>
        ) : null}
      </div>
      {browsing ? (
        <CataloguePicker
          title="Product catalogue"
          withUnits
          allowDiscount={false}
          index={index}
          currency={currency}
          destination="this order"
          priceHint="Leave the price empty to use what was last paid to this vendor, else the item's cost."
          quantityHere={held}
          onAdd={take}
          onClose={() => setBrowsing(false)}
        />
      ) : null}
    </div>
  );
}
