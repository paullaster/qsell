'use client';

import { X, Trash2, ShoppingBag, ArrowRight, ShieldCheck, LogIn } from 'lucide-react';
import Link from 'next/link';
import { productHref } from '@/lib/product-link';
import { cartTaxRows, cartTotals } from '@/lib/cartMoney';
import { keyOfLine, priceOfLine, roomOfLine, type CartLine } from '@/lib/cart-lines';
import { unitLabel } from '@/lib/shop-units';
import { dayWords } from '@/components/store/product/BestBeforeChoice';
import { useCart } from '@/components/store/cart/CartProvider';
import { useStore } from '@/components/store/StoreContext';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { AppImage } from '@/components/ui/AppImage';
import { QuantityStepper } from '@/components/store/QuantityStepper';
import { perUnitSuffix } from '@/lib/cart-quantity';
import { PackagingOptions } from '@/components/store/PackagingOptions';
import { PackageCartLines, packagesTotal } from '@/components/store/cart/PackageCartLines';

export type CartItem = CartLine;

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

/** The cart, as a panel from the right. Nothing renders (and nothing is wired) while it is shut. */
export function CartDrawer({ isOpen, onClose }: CartDrawerProps) {
  return isOpen ? <OpenCart onClose={onClose} /> : null;
}

function OpenCart({ onClose }: { onClose: () => void }) {
  const { lines: items, ready, setQuantity, remove, packages, packageChecks } = useCart();
  const { money, paymentLabels, sessionName } = useStore();
  const isSignedIn = sessionName !== null;
  const panelRef = useModalKeys<HTMLDivElement>(onClose);

  const baseTotals = cartTotals(items);
  // Packages are priced by the shop (their tax is worked out when the order is placed), so they are added to what is shown.
  const packageSum = packagesTotal(packages, packageChecks);
  const totals = { ...baseTotals, subtotal: baseTotals.subtotal + packageSum, totalAmount: baseTotals.totalAmount + packageSum };
  const hasAnything = items.length > 0 || packages.length > 0;
  const taxRows = cartTaxRows(items);
  const checkoutWith =
    paymentLabels.length > 0
      ? `Check out with ${paymentLabels.join(', ')}.`
      : 'Add items when you are ready to check out.';

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      <div
        onClick={onClose}
        aria-hidden="true"
        className="absolute inset-0 bg-backdrop/70 backdrop-blur-sm transition-opacity"
      />

      <div className="fixed inset-y-0 right-0 flex w-full max-w-full sm:w-auto sm:pl-10">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="cart-title"
          className="flex h-dvh w-full max-w-full flex-col border-l border-line bg-surface-raised text-fg-strong shadow-2xl sm:w-screen sm:max-w-md"
        >
          <div className="flex items-center justify-between border-b border-line p-4 sm:p-6">
            <div className="flex min-w-0 items-center gap-2">
              <ShoppingBag className="h-5 w-5 text-indigo-400" />
              <h2 id="cart-title" className="truncate text-base font-bold text-fg-strong">Your Cart</h2>
              <span className="shrink-0 rounded-md border border-indigo-500/20 bg-indigo-500/10 px-2 py-0.5 text-xs font-semibold text-indigo-400">
                {items.length + packages.length} {items.length + packages.length === 1 ? 'item' : 'items'}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-hover hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-indigo-500"
              aria-label="Close cart"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
            {!ready ? (
              <p className="py-16 text-center text-sm text-fg-muted" aria-busy="true">
                Checking your cart…
              </p>
            ) : null}
            {ready && !hasAnything ? (
              <div className="space-y-4 py-16 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-surface-sunken text-fg-subtle">
                  <ShoppingBag className="h-8 w-8" />
                </div>
                <h3 className="text-base font-semibold text-fg-strong">Your cart is empty</h3>
                <p className="mx-auto max-w-xs text-sm text-fg-muted">
                  Browse the catalog. {checkoutWith}
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-11 cursor-pointer rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-md transition-colors hover:bg-indigo-500"
                >
                  Continue Shopping
                </button>
              </div>
            ) : null}
            {ready ? <PackageCartLines onNavigate={onClose} /> : null}
            {ready && items.length > 0 ? (
              items.map((line) => {
                const { product, quantity, unit } = line;
                const key = keyOfLine(line);
                const room = roomOfLine(items, line);
                const price = priceOfLine(line);
                const lineAmount = Math.round(price * quantity * 100) / 100;
                return (
                  <div
                    key={key}
                    className="flex items-start gap-3.5 rounded-lg border border-line bg-surface p-3.5"
                  >
                    <AppImage
                      src={product.imageUrl}
                      alt={product.name}
                      width={64}
                      height={64}
                      sizes="64px"
                      className="h-16 w-16 shrink-0 rounded-lg bg-surface-raised object-cover"
                      referrerPolicy="no-referrer"
                    />

                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="text-sm font-semibold text-fg-strong">
                        <Link href={productHref(product)} onClick={onClose} className="hover:underline">
                          {product.name}
                        </Link>
                      </h3>
                      <div className="font-mono text-sm font-bold text-fg-strong">
                        {money(lineAmount)}
                        <span className="font-normal text-fg-subtle">
                          {' '}
                          @ {money(price)}
                          {unit === undefined ? perUnitSuffix(product) : ''}
                        </span>
                      </div>
                      {line.batch === undefined ? null : <p className="text-xs text-fg-muted" data-testid="cart-best-before">Best before {dayWords(line.batch.expiresOn)}</p>}
                      {unit === undefined ? null : (
                        <p className="text-xs text-fg-muted" data-testid="cart-unit">
                          {unitLabel(unit)}, {String(quantity * unit.qtyPerBase)} {product.baseUnitName.toLowerCase()} in all
                        </p>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <QuantityStepper
                          label={`quantity of ${unit === undefined ? product.name : `${product.name}, ${unitLabel(unit)}`}`}
                          value={quantity}
                          decimals={room.decimals}
                          {...(unit === undefined ? { unitCode: product.baseUnitCode } : {})}
                          available={room.available}
                          limits={room.limits}
                          onChange={(next) => setQuantity(key, next)}
                        />

                        <button
                          type="button"
                          onClick={() => remove(key)}
                          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg text-fg-subtle transition-colors hover:text-red-600 focus-visible:outline-2 focus-visible:outline-indigo-500"
                          title="Remove item"
                          aria-label={`Remove ${unit === undefined ? product.name : `${product.name}, ${unitLabel(unit)}`}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : null}
            {ready && items.some((line) => line.product.isCheckoutPackaging !== true) ? <PackagingOptions /> : null}
          </div>

          {hasAnything && (
            <div className="space-y-4 border-t border-line bg-surface p-4 sm:p-6">
              {!isSignedIn ? (
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-3.5 sm:p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                      <LogIn className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-fg-strong">Already have an account?</p>
                      <p className="mt-0.5 text-sm leading-relaxed text-fg-muted">
                        Sign in to use your saved details. Your cart will be here when you return.
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                        <Link
                          href="/login?callbackUrl=%2F"
                          className="inline-flex min-h-10 touch-manipulation items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                        >
                          Sign in
                        </Link>
                        <Link
                          href="/register?callbackUrl=%2F"
                          className="min-h-10 touch-manipulation content-center text-sm font-medium text-indigo-600 underline underline-offset-2 hover:text-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300"
                        >
                          Create account
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5 text-sm text-fg-muted">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-mono text-fg-strong">{money(totals.subtotal)}</span>
                </div>
                {taxRows.map((row) => (
                  <div key={row.key} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{row.label}</span>
                    <span className="shrink-0 font-mono text-fg-strong">{money(row.amount)}</span>
                  </div>
                ))}
                {totals.shippingFee > 0 ? (
                  <div className="flex justify-between">
                    <span>Shipping</span>
                    <span className="font-mono text-fg-strong">{money(totals.shippingFee)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-line pt-2 text-sm font-bold text-fg-strong">
                  <span>Total</span>
                  <span className="font-mono text-fg-strong">{money(totals.totalAmount)}</span>
                </div>
              </div>

              <Link
                href="/checkout"
                onClick={onClose}
                className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 transition-all hover:bg-indigo-500 active:scale-98"
              >
                Proceed to secure checkout
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              <div className="flex items-center justify-center gap-1.5 text-center text-xs text-fg-muted">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  {paymentLabels.length > 0
                    ? `Secure checkout with ${paymentLabels.join(' · ')}`
                    : 'Secure checkout'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
