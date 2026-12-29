'use client';

import { Tell } from '@/components/feedback/Tell';
import { useCompanyCurrency } from '@/components/company-currency';
import { useEffect, useMemo, useState } from 'react';
import { Gift, LayoutGrid, Package } from 'lucide-react';
import { sellingCatalogueAction } from '@/server/domains/selling/catalogue-actions';
import { CataloguePicker } from '@/components/admin/quote-layout/CataloguePicker';
import { QuickAdd } from '@/components/admin/quote-layout/QuickAdd';
import { KitPicker } from '@/components/admin/selling/KitPicker';
import { buildCatalogueIndex, type CatalogueProduct, type HeldLine } from '@/lib/catalogue-entry';
import type { CatalogueEntry } from '@/lib/quote-layout';
import type { KitCard, SellingCatalogue } from '@/lib/selling/catalogue';
import { buttonClass } from '@/components/ui/screen-kit';

export type EntryBatch = {
  entry: Omit<CatalogueEntry, 'sectionId'>;
  product: CatalogueProduct;
  kit: KitCard | null;
}[];

/**
 * Where lines are put on a sales order, credit sale or sales invoice, the way they are on a quote: type a name or code and press Enter,
 * browse the whole catalogue, add a kit or hamper, or build a package. The catalogue is read once the screen opens; until it arrives
 * the person can still add a package.
 */
export function SellingEntry({
  document,
  noun,
  canPrice,
  canDiscount,
  held,
  heldLines,
  onEntries,
  onPackage,
}: {
  document: 'sales_order' | 'sales_invoice' | 'credit_sale';
  noun: string;
  canPrice: boolean;
  canDiscount: boolean;
  /** How much of the item the document already holds, or null. */
  held: (productId: string) => number | null;
  /** The same, line by line with each line's unit, so the catalogue shows the item in the unit it is held in. */
  heldLines: (productId: string) => HeldLine[];
  onEntries: (batch: EntryBatch) => void;
  onPackage: () => void;
}) {
  const companyCurrency = useCompanyCurrency() ?? '';
  const [catalogue, setCatalogue] = useState<SellingCatalogue | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [kitsOpen, setKitsOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void sellingCatalogueAction(document).then((r) => {
      if (!live) return;
      if (r.ok) setCatalogue(r.data);
      else setFailed(r.error);
    });
    return () => {
      live = false;
    };
  }, [document]);
  const index = useMemo(() => buildCatalogueIndex(catalogue?.products ?? []), [catalogue]);
  const byId = useMemo(
    () => new Map((catalogue?.products ?? []).map((p) => [p.id, p])),
    [catalogue],
  );
  const kitOf = useMemo(
    () => new Map((catalogue?.kits ?? []).map((k) => [k.productId, k])),
    [catalogue],
  );
  const kits = catalogue?.kits ?? [];
  const take = (entries: Omit<CatalogueEntry, 'sectionId'>[]) => {
    const batch: EntryBatch = [];
    for (const entry of entries) {
      const product = byId.get(entry.productId);
      if (product !== undefined) batch.push({ entry, product, kit: kitOf.get(product.id) ?? null });
    }
    if (batch.length > 0) onEntries(batch);
  };

  return (
    <div
      className="overflow-hidden rounded-xl border border-line bg-surface"
      data-testid="selling-entry"
    >
      {failed === null ? (
        <QuickAdd
          index={index}
          currency={companyCurrency}
          destination={`this ${noun}`}
          countHere={() => 0}
          quantityHere={held}
          heldLines={heldLines}
          withUnits
          allowPrice={canPrice}
          allowDiscount={canDiscount}
          onAdd={(entry) => take([entry])}
        />
      ) : (
        <Tell kind="error" title={failed} />
      )}
      <div className="flex flex-wrap gap-2 border-t border-line bg-surface-sunken p-3">
        <button
          type="button"
          className={`${buttonClass} gap-1.5`}
          onClick={() => setBrowsing(true)}
          disabled={catalogue === null}
        >
          <LayoutGrid className="size-4" aria-hidden />
          Browse catalogue
        </button>
        <button type="button" className={`${buttonClass} gap-1.5`} onClick={onPackage}>
          <Package className="size-4" aria-hidden />
          Add a package
        </button>
        {kits.length === 0 ? null : (
          <button
            type="button"
            className={`${buttonClass} gap-1.5`}
            onClick={() => setKitsOpen(true)}
          >
            <Gift className="size-4" aria-hidden />
            Add a kit or hamper
          </button>
        )}
        {catalogue === null && failed === null ? (
          <p className="self-center text-xs text-fg-muted" aria-busy="true">
            Loading the catalogue…
          </p>
        ) : null}
      </div>
      {browsing ? (
        <CataloguePicker
          title="Product catalogue"
          withUnits
          allowPrice={canPrice}
          allowDiscount={canDiscount}
          index={index}
          currency={companyCurrency}
          destination={`this ${noun}`}
          priceHint="Leave the price empty to use the customer's price. A price you type is kept on the line."
          quantityHere={held}
          heldLines={heldLines}
          onAdd={take}
          onClose={() => setBrowsing(false)}
        />
      ) : null}
      {kitsOpen ? (
        <KitPicker
          kits={kits}
          onAdd={(kit, quantity) => {
            const product = byId.get(kit.productId);
            if (product !== undefined)
              onEntries([
                {
                  entry: {
                    productId: kit.productId,
                    quantity,
                    unitPrice: null,
                    discountPercent: 0,
                  },
                  product,
                  kit,
                },
              ]);
          }}
          onClose={() => setKitsOpen(false)}
        />
      ) : null}
    </div>
  );
}
