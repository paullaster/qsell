'use client';

import { useEffect, useState } from 'react';
import { shopBatchChoicesAction, type ShopBatchChoice } from '@/server/domains/catalog/storefront-actions';

/** "12 Mar 2027", read from a date with no time zone in it so it never moves a day. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The best-before dates of an item that has them, read after the page is drawn so the page never waits. Shows nothing when there is
 * only one date or none to choose between. The choice is `null` for "as it comes", which is what the shop does when nobody chooses.
 */
export function BestBeforeChoice({ productId, choice, onChoice, onLoaded }: { productId: string; choice: ShopBatchChoice | null; onChoice: (next: ShopBatchChoice | null) => void; onLoaded?: (all: ShopBatchChoice[]) => void }) {
  const [all, setAll] = useState<ShopBatchChoice[] | null>(null);
  useEffect(() => {
    let live = true;
    const id = window.setTimeout(() => {
      void shopBatchChoicesAction(productId).then((res) => {
        if (!live) return;
        const rows = res.ok ? res.data : [];
        setAll(rows);
        onLoaded?.(rows);
      });
    }, 0);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
    // The answer is for the product; the callback is the page's own and may change every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);
  if (all === null || all.length < 2) return null;
  return (
    <fieldset className="space-y-2" data-testid="best-before">
      <legend className="text-sm font-medium text-fg-muted">Best before</legend>
      <div role="radiogroup" aria-label="Best before" className="grid gap-2 min-[420px]:grid-cols-2">
        {[null, ...all].map((b) => {
          const chosen = (b?.id ?? null) === (choice?.id ?? null);
          return (
            <button key={b?.id ?? 'as-it-comes'} type="button" role="radio" aria-checked={chosen} data-best-before={b?.expiresOn ?? 'any'} onClick={() => onChoice(b)} className={`min-h-12 cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors ${chosen ? 'border-indigo-500 bg-indigo-500/10' : 'border-line bg-surface hover:bg-hover'}`}>
              <span className="block text-sm font-semibold text-fg-strong">{b === null ? 'As it comes' : dayWords(b.expiresOn)}</span>
              <span className="block text-xs text-fg-muted">{b === null ? 'The shop gives you the oldest date first' : `${String(b.available)} available`}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
