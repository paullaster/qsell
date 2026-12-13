'use client';

import { useId, useMemo, useState } from 'react';
import { Gift, Plus, X } from 'lucide-react';
import { useModalKeys } from '@/components/ui/useModalKeys';
import { buttonClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { kitParts, type KitCard } from '@/lib/selling/catalogue';

const money = (amount: number): string =>
  new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency: 'KES',
    currencyDisplay: 'code',
  }).format(amount);

/** The kits and hampers on offer: what each holds and sells for, with the number wanted beside it. Adding one leaves the list open for the next. */
export function KitPicker({
  kits,
  onAdd,
  onClose,
}: {
  kits: readonly KitCard[];
  onAdd: (kit: KitCard, quantity: number) => void;
  onClose: () => void;
}) {
  const id = useId();
  const dialogRef = useModalKeys<HTMLElement>(onClose);
  const [query, setQuery] = useState('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [added, setAdded] = useState('');
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return kits.filter((k) =>
      words.every((w) => `${k.name} ${k.sku} ${kitParts(k)}`.toLowerCase().includes(w)),
    );
  }, [kits, query]);
  const add = (kit: KitCard) => {
    const n = Number(counts[kit.productId] ?? '1');
    if (!Number.isFinite(n) || n <= 0) return;
    onAdd(kit, n);
    setAdded(`${String(n)} × ${kit.name} added.`);
    setCounts((c) => ({ ...c, [kit.productId]: '1' }));
  };
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-2 backdrop-blur-sm sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Kits and hampers"
        className="flex max-h-[96dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface-raised shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-line p-3 sm:p-4">
          <h2 className="flex items-center gap-2 font-semibold text-fg-strong">
            <Gift className="size-5" aria-hidden />
            Kits and hampers
          </h2>
          <button
            type="button"
            className="inline-flex size-10 cursor-pointer items-center justify-center rounded-lg hover:bg-hover"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="border-b border-line p-3 sm:px-4">
          <label className="block text-xs font-medium text-fg" htmlFor={`${id}-q`}>
            Search kits
          </label>
          <input
            id={`${id}-q`}
            type="search"
            autoFocus
            autoComplete="off"
            className={`${fieldClass} mt-1`}
            placeholder="A name, a code or something inside"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ul
          className="grid min-h-0 flex-1 gap-2 overflow-y-auto p-3 sm:grid-cols-2 sm:p-4"
          aria-label="Kits and hampers on offer"
        >
          {shown.map((kit) => (
            <li
              key={kit.productId}
              data-kit={kit.productId}
              className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold break-words text-fg-strong">{kit.name}</p>
                  <p className="text-xs text-fg-muted">{kit.sku}</p>
                </div>
                {kit.price === null ? null : (
                  <p className="shrink-0 font-mono text-sm font-bold text-fg-strong tabular-nums">
                    {money(kit.price)}
                  </p>
                )}
              </div>
              <p className="text-xs text-fg-muted">{kitParts(kit)}</p>
              <div className="mt-auto flex items-end gap-2">
                <label className="text-xs font-medium text-fg">
                  How many
                  <input
                    type="number"
                    inputMode="decimal"
                    min="1"
                    step="1"
                    className={`${fieldClass} mt-1 w-24 text-right font-mono`}
                    value={counts[kit.productId] ?? '1'}
                    onChange={(e) => setCounts((c) => ({ ...c, [kit.productId]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        add(kit);
                      }
                    }}
                  />
                </label>
                <button
                  type="button"
                  className={`${primaryClass} min-h-10 gap-1.5 px-4`}
                  onClick={() => add(kit)}
                  aria-label={`Add ${kit.name}`}
                >
                  <Plus className="size-4" aria-hidden />
                  Add
                </button>
              </div>
            </li>
          ))}
          {shown.length === 0 ? (
            <li className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted sm:col-span-2">
              {kits.length === 0
                ? 'No kits or hampers are set up to sell here.'
                : 'No kit matches that.'}
            </li>
          ) : null}
        </ul>
        <footer className="flex items-center justify-between gap-3 border-t border-line p-3 sm:px-4">
          <p
            role="status"
            aria-live="polite"
            className="text-sm text-emerald-800 dark:text-emerald-300"
          >
            {added}
          </p>
          <button type="button" className={buttonClass} onClick={onClose}>
            Done
          </button>
        </footer>
      </section>
    </div>
  );
}
