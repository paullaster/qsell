'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { Tell } from '@/components/feedback/Tell';
import { useEffect, useState } from 'react';
import { quotePackageBuilderAction } from '@/server/domains/quotes/actions';
import { resolveStoredPicksLenient, storedPicks, wordsList, type ShopPackage, type StoredPick } from '@/server/domains/pricing/domain/package-shop';
import { PackageBuilder } from '@/components/store/product/PackageBuilder';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import type { Choice } from '@/lib/payment-options';

interface Loaded {
  package: ShopPackage;
  available: string[];
}

export interface ChosenPackage {
  productId: string;
  servings: number;
  picks: StoredPick[];
  summary: string;
  note: string;
}

/**
 * Choosing a package for a quote with the same builder the shop uses. A new line starts from a package picked here; an existing line
 * reopens on its kept choices (a choice the package no longer offers is left empty, so a replacement can be picked).
 */
/** Where a package dialog finds its packages and opens one: a quote's (the default), or another document's with its own permission. */
export interface PackageDialogSource {
  /** The lookup that lists the packages. */
  source: string;
  /** Opens one package's builder. */
  load: (productId: string) => Promise<{ ok: true; data: Loaded | null } | { ok: false; error: string }>;
  /** The button's words ("Add to the quote"). */
  addLabel: string;
}

const QUOTE_SOURCE: PackageDialogSource = { source: 'quote-packages', load: quotePackageBuilderAction, addLabel: 'Add to the quote' };

export function QuotePackageDialog({ money, editing, onClose, onChosen, from = QUOTE_SOURCE }: { money: (amount: number) => string; editing?: { productId: string; servings: number; picks: StoredPick[]; note?: string }; onClose: () => void; onChosen: (chosen: ChosenPackage) => void; from?: PackageDialogSource }) {
  const [product, setProduct] = useState<Choice | null>(null);
  const productId = editing?.productId ?? product?.id ?? null;
  const [loaded, setLoaded] = useState<{ id: string; result: Loaded | 'missing' | 'failed' } | null>(null);

  useEffect(() => {
    if (productId === null) return;
    let live = true;
    void from.load(productId)
      .then((r) => {
        if (live) setLoaded({ id: productId, result: r.ok ? (r.data ?? 'missing') : 'failed' });
      })
      .catch(() => {
        if (live) setLoaded({ id: productId, result: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [productId, from]);

  const ready = productId !== null && loaded !== null && loaded.id === productId ? loaded.result : null;
  const pkg = ready !== null && ready !== 'missing' && ready !== 'failed' ? ready : null;
  // Parts the package no longer offers are left out, so the person sees what is missing and chooses again.
  const kept = editing === undefined || pkg === null ? null : resolveStoredPicksLenient(pkg.package, editing.picks);
  const initial = editing === undefined || kept === null ? undefined : { picks: kept.picks, servings: editing.servings, note: editing.note ?? '' };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-backdrop/70 p-0 sm:items-center sm:p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label="Choose a package" className="max-h-dvh w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl border border-line bg-surface-raised p-4 shadow-2xl sm:rounded-2xl sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-fg-strong">{editing === undefined ? 'Add a package' : 'Change the choices'}</h2>
          <button type="button" onClick={onClose} className="min-h-10 cursor-pointer rounded-lg px-3 text-sm font-medium text-fg-muted hover:bg-hover">Close</button>
        </div>
        {editing === undefined ? <ChoicePicker label="Package" source={from.source} choice={product} onChoice={setProduct} placeholder="Search packages…" /> : null}
        {productId !== null && ready === null ? <LiveRegion as="p" kind="status" className="text-sm text-fg-muted">Opening the package…</LiveRegion> : null}
        {ready === 'missing' ? <Tell kind="error" title="That product is not a package any more." /> : null}
        {ready === 'failed' ? <Tell kind="error" title="The package could not be opened. Please try again." /> : null}
        {kept !== null && kept.missing.length > 0 ? <Tell kind="warning" title={`The package no longer offers: ${kept.missing.join(', ')}. Choose a replacement.`} /> : null}
        {pkg !== null ? (
          <PackageBuilder
            key={pkg.package.productId}
            productName={pkg.package.name}
            builder={pkg}
            money={money}
            watchStock={false}
            servingsLabel="Servings"
            submitLabel={editing === undefined ? from.addLabel : 'Save choices'}
            {...(initial === undefined ? {} : { initial })}
            onSubmit={(picks, servings, _intent, note) => {
              const kept = storedPicks(pkg.package, picks);
              // The line reads as the choices, as the server will write it.
              const summary = `${pkg.package.name}: ${wordsList(kept.map((p) => (p.count > 1 ? `${String(p.count)} × ${p.name}` : p.name)))}`;
              onChosen({ productId: pkg.package.productId, servings, picks: kept, summary, note });
              return Promise.resolve(null);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
