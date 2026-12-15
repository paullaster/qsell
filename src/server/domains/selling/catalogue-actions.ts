'use server';

import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { productPackages } from '@/server/db/drizzle/schema';
import { requirePermission } from '@/server/domains/access-control/guard';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { getContainer } from '@/server/di/container';
import { CatalogService } from '@/server/domains/catalog/service';
import type { CatalogueProduct } from '@/lib/catalogue-entry';
import { isOfferedIn, type OfferType } from '@/lib/offered-in';
import { sellingCatalogueFor, type SellingCatalogue } from '@/lib/selling/catalogue';
import { alternateUnits } from '@/server/domains/units/product-units';

/** Each document's own permission and the place a product must be offered in to appear in it. */
const DOCUMENTS: Record<string, { permission: PermissionKey; offer: OfferType }> = {
  sales_order: { permission: 'sales_orders:create', offer: 'sales_order' },
  sales_invoice: { permission: 'sales_invoices:create', offer: 'sales_invoice' },
  credit_sale: { permission: 'credit_sales:create', offer: 'credit_sale' },
};

export type SellingCatalogueResult =
  { ok: true; data: SellingCatalogue } | { ok: false; error: string };

/**
 * What a person may browse when taking a sales order, credit sale or sales invoice: the products offered in that document and the kits and
 * hampers among them. The document type is untrusted; the person needs the permission of taking that document, and the same
 * rules as the search boxes apply (for sale, switched on, not kept for packages, offered here). Packages are chosen with their builder.
 */
export async function sellingCatalogueAction(document: unknown): Promise<SellingCatalogueResult> {
  const doc = typeof document === 'string' ? DOCUMENTS[document] : undefined;
  if (doc === undefined) return { ok: false, error: 'That kind of document is not known.' };
  await requirePermission(doc.permission);
  try {
    const c = getContainer();
    const companyId = (await c.companySettings.ensureSeeded()).id;
    const [all, packaged, kits] = await Promise.all([
      CatalogService.getAllProducts(),
      drizzleDb
        .select({ id: productPackages.productId })
        .from(productPackages)
        .where(eq(productPackages.isActive, true)),
      c.kitConfig.list(companyId),
    ]);
    const packageIds = new Set(packaged.map((p) => p.id));
    const products: CatalogueProduct[] = all
      .filter(
        (p) =>
          p.isActive &&
          p.isSellable &&
          p.soldOnlyInPackages !== true &&
          isOfferedIn(p.offeredIn, doc.offer) &&
          !packageIds.has(p.id),
      )
      .map((p) => ({
        id: p.id,
        sku: p.sku,
        stockCode: p.stockCode,
        name: p.name,
        category: p.category,
        brand: p.brand,
        isSellable: p.isSellable,
        price: p.price,
        costPrice: p.costPrice,
        taxRate: p.taxRate,
        isTaxInclusive: p.isTaxInclusive,
        stockQuantity: p.stockQuantity,
        reservedQuantity: p.reservedQuantity,
        imageUrl: p.imageUrl,
        baseUnitId: p.baseUnitId,
        baseUnitCode: p.baseUnitCode,
        baseUnitName: p.baseUnitName,
        ...(p.tracking === undefined ? {} : { tracking: p.tracking }),
      }));
    // The units each item is also sold in, so a unit already on the document is offered again by its size.
    const units = await alternateUnits(drizzleDb, products.map((p) => p.id));
    const withUnits = products.map((p) => {
      const own = units.get(p.id);
      return own === undefined ? p : { ...p, units: own };
    });
    return { ok: true, data: sellingCatalogueFor(withUnits, kits) };
  } catch (error) {
    console.error('[selling] catalogue', error);
    return { ok: false, error: 'The catalogue could not be loaded. Please try again.' };
  }
}
