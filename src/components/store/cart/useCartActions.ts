'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import type { PublicProduct, ShopUnit } from '@/types/index';
import { unitLabel } from '@/lib/shop-units';
import { cartQuantityWords } from '@/lib/cart-quantity';
import { productHref } from '@/lib/product-link';
import { dayWords } from '@/components/store/product/BestBeforeChoice';
import { useCart } from '@/components/store/cart/CartProvider';
import { useToast } from '@/components/store/ToastProvider';

/** "Add to cart" and "Buy now" for a product, each telling the shopper what happened in plain words. */
export function useCartActions() {
  const cart = useCart();
  const toast = useToast();
  const router = useRouter();

  const addToCart = useCallback(
    (product: PublicProduct, quantity = 1, unit?: ShopUnit, batch?: { id: string; expiresOn: string }): boolean => {
      // A package is built from choices, so it is never added as it stands: the shopper goes to its page to choose.
      if (product.isPackage === true) {
        toast({ type: 'info', title: 'Choose your options', message: `${product.name} is made to order. Pick what you want on its page.` });
        router.push(productHref(product));
        return false;
      }
      const outcome = cart.add(product, quantity, unit, batch);
      const base = unit === undefined ? product.name : `${product.name} (${unitLabel(unit)})`;
      const what = batch === undefined ? base : `${base}, best before ${dayWords(batch.expiresOn)}`;
      const most = (n: number): string => (unit === undefined ? cartQuantityWords(n, product) : String(Math.floor(n / unit.qtyPerBase + 1e-9)));
      if (outcome === 'sold_out') {
        toast({ type: 'error', title: 'Sold out', message: `${what} is out of stock right now.` });
        return false;
      }
      if (outcome === 'short_of_minimum') {
        toast({ type: 'error', title: 'Not enough in stock', message: `${product.name} is sold in lots of at least ${cartQuantityWords(product.minOrderQty ?? 1, product)}, and there is less than that in stock.` });
        return false;
      }
      if (outcome === 'at_maximum') {
        toast({ type: 'warning', title: 'Added, up to the most you can buy', message: `The most you can buy of ${product.name} is ${most(product.maxOrderQty ?? 1)}.` });
        return true;
      }
      if (outcome === 'capped') {
        toast({ type: 'warning', title: 'Added, up to what is in stock', message: `Only ${most(product.stockQuantity - product.reservedQuantity)} of ${what} available.` });
        return true;
      }
      toast({ type: 'success', title: 'Added to your cart', message: `${what} is in your cart.` });
      return true;
    },
    [cart, toast, router],
  );

  const buyNow = useCallback(
    (product: PublicProduct, quantity = 1, unit?: ShopUnit, batch?: { id: string; expiresOn: string }) => {
      // Straight to checkout, where the cart is shown in full before anything is paid.
      if (addToCart(product, quantity, unit, batch)) router.push('/checkout');
    },
    [addToCart, router],
  );

  return { addToCart, buyNow };
}
