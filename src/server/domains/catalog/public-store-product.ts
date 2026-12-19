import { stableMediaUrl } from '@/lib/media-urls';
import type { PublicProduct } from '@/types/index';

/** The explicit public website/storefront contract. Keep internal inventory and cost fields out. */
export function publicStoreProduct(product: PublicProduct, origin: string) {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    slug: product.slug,
    description: product.description,
    category: product.category,
    brand: product.brand,
    price: product.price,
    compareAtPrice: product.compareAtPrice,
    taxRate: product.taxRate,
    isTaxInclusive: product.isTaxInclusive,
    inventoryKind: product.inventoryKind ?? 'inventory',
    stockQuantity: product.stockQuantity,
    baseUnitCode: product.baseUnitCode,
    baseUnitName: product.baseUnitName,
    imageUrl: stableMediaUrl(product.imageUrl, origin),
    additionalImages: (product.additionalImages ?? []).map((url) => stableMediaUrl(url, origin)),
    specifications: product.specifications,
    tags: product.tags,
    updatedAt: product.updatedAt,
  };
}
