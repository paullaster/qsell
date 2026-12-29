'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Suspense, use } from 'react';
import type { PublicProduct } from '@/types/index';
import type { ShopBuilder } from '@/server/domains/pricing/package-shop-service';
import { allowsCart } from '@/server/domains/pricing/domain/package-order-mode';
import { ProductPurchase } from '@/components/store/product/ProductPurchase';
import { ShopPackageBuilder } from '@/components/store/product/ShopPackageBuilder';
import { PackageOrderAgain } from '@/components/store/product/PackageOrderAgain';
import { StartGroupOrder } from '@/components/store/product/StartGroupOrder';

function Choice({ product, builder, initialUnitId }: { product: PublicProduct; builder: Promise<ShopBuilder | null>; initialUnitId: string | undefined }) {
  const found = use(builder);
  // An ordinary product keeps its ordinary purchase panel.
  if (found === null) return <ProductPurchase product={product} initialUnitId={initialUnitId} />;
  if (!found.offered) {
    return <LiveRegion as="p" kind="status" className="rounded-xl border border-line bg-surface p-4 text-sm font-medium text-fg-muted">{product.name} is not available right now. Please check back soon.</LiveRegion>;
  }
  const cartAllowed = allowsCart(found.package.orderMode);
  return (
    <div className="space-y-4">
      {cartAllowed ? <PackageOrderAgain productId={product.id} /> : null}
      <ShopPackageBuilder productName={product.name} builder={found} />
      {cartAllowed ? <StartGroupOrder productId={product.id} /> : null}
    </div>
  );
}

/**
 * The buy panel of a product page. The page does not wait to know whether the product is a package: the answer streams in here
 * (package choices, and what stock allows) while the rest of the page is already on screen.
 */
export function PackageBuyPanel({ product, builder, initialUnitId }: { product: PublicProduct; builder: Promise<ShopBuilder | null>; /** The unit a link asked the page to open on (a carton). */ initialUnitId?: string }) {
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading your choices" className="h-40 animate-pulse rounded-xl bg-surface-sunken" />}>
      <Choice product={product} builder={builder} initialUnitId={initialUnitId} />
    </Suspense>
  );
}
