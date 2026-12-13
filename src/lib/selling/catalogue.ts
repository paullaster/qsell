import type { CatalogueProduct } from '@/lib/catalogue-entry';
import type { CatalogueEntry } from '@/lib/quote-layout';
import type { DocLine } from '@/lib/selling/lines';

/** A kit or hamper as the document screens show it: what it holds and what it sells for. */
export interface KitCard {
  productId: string;
  name: string;
  sku: string;
  price: number | null;
  parts: { name: string; quantity: number; unit: string }[];
}

/** What a person may browse when taking a sales order, credit sale or sales invoice. */
export interface SellingCatalogue {
  products: CatalogueProduct[];
  kits: KitCard[];
}

interface KitSource {
  productId: string;
  productName: string;
  sku: string;
  price: number | null;
  isActive: boolean;
  components: { name: string; quantity: number; unit: string; unavailable: boolean }[];
}

/** The kits that can be sold now: switched on, every part still there, and the kit itself among the products on offer. */
export function sellingCatalogueFor(
  products: CatalogueProduct[],
  kits: readonly KitSource[],
): SellingCatalogue {
  const offered = new Set(products.map((p) => p.id));
  return {
    products,
    kits: kits
      .filter(
        (k) =>
          k.isActive &&
          offered.has(k.productId) &&
          k.components.length > 0 &&
          k.components.every((c) => !c.unavailable),
      )
      .map((k) => ({
        productId: k.productId,
        name: k.productName,
        sku: k.sku,
        price: k.price,
        parts: k.components.map((c) => ({ name: c.name, quantity: c.quantity, unit: c.unit })),
      })),
  };
}

const cents = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const thousandths = (n: number): number => Math.round(n * 1000) / 1000;

/** The words under a kit's name: "2 × Bread, Milk, 1 × Jam". */
export function kitParts(kit: KitCard): string {
  return kit.parts
    .map((p) => (p.quantity === 1 ? p.name : `${String(p.quantity)} × ${p.name}`))
    .join(', ');
}

/**
 * Puts what was chosen in the catalogue or typed in the quick add onto the document. An item added again in the same unit with no price or
 * discount of its own takes more on its existing line; anything else is a line of its own so nothing a person typed is merged away.
 */
export function addEntry(
  lines: readonly DocLine[],
  entry: Omit<CatalogueEntry, 'sectionId'>,
  product: CatalogueProduct,
  kit: KitCard | null,
  key: string,
  rights: { canPrice: boolean; canDiscount: boolean },
): DocLine[] {
  const unit = entry.unit ?? null;
  const price = rights.canPrice ? entry.unitPrice : null;
  const discount =
    rights.canDiscount && entry.discountPercent > 0
      ? ({ kind: 'percent', value: entry.discountPercent } as const)
      : null;
  if (price === null && discount === null) {
    const same = lines.findIndex(
      (l) =>
        l.package === undefined &&
        l.productId === product.id &&
        (l.unit?.id ?? null) === (unit?.id ?? null) &&
        l.lot === undefined &&
        l.price === undefined &&
        l.discount === undefined,
    );
    if (same >= 0) {
      return lines.map((l, at) =>
        at === same
          ? { ...l, quantity: String(thousandths((Number(l.quantity) || 0) + entry.quantity)) }
          : l,
      );
    }
  }
  const base = product.price ?? null;
  const line: DocLine = {
    key,
    productId: product.id,
    name: product.name,
    quantity: String(entry.quantity),
    listPrice: base === null ? null : unit === null ? base : cents(base * unit.perUnit),
    basePrice: base,
    ...(product.baseUnitCode === null ||
    product.baseUnitCode === undefined ||
    product.baseUnitCode === ''
      ? {}
      : { baseUnit: product.baseUnitCode }),
    ...(product.tracking === undefined || product.tracking === 'none' ? {} : { tracksBatches: true }),
    ...(unit === null || unit.perUnit === 1
      ? {}
      : { unit: { id: unit.id, code: unit.code, size: unit.perUnit } }),
    ...(price === null ? {} : { price }),
    ...(discount === null ? {} : { discount }),
    ...(kit === null ? {} : { kit: kitParts(kit) }),
  };
  return [...lines, line];
}
