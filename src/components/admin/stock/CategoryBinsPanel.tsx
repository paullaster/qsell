'use client';

import { useState } from 'react';
import { categoryBinsAction, removeCategoryBinAction, setCategoryBinAction, type BinLocationView } from '@/server/domains/stock/bin-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import { useServerRead } from '@/components/ui/useServerRead';
import { LoadFailed, Message, attempt, cardClass, primaryClass, type Notice } from '@/components/ui/screen-kit';
import type { Choice } from '@/lib/payment-options';

/**
 * The bin each category goes to when its product has no bin of its own: the step after the product's own bin and before the receiving
 * bin. One per category in each place. Design: docs/architecture/bins-and-putaway.md §4.5.
 */
export function CategoryBinsPanel({ location, may }: { location: BinLocationView; may: boolean }) {
  const { value, reload } = useServerRead(() => categoryBinsAction(location.id), location.id);
  const [category, setCategory] = useState<Choice | null>(null);
  const [bin, setBin] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const save = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(setCategoryBinAction(location.id, { categoryId: category?.id, binId: bin?.id }));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setNotice({ kind: 'ok', text: `${category?.label ?? 'The category'} goes to ${bin?.label ?? 'that bin'}.` });
      setCategory(null);
      setBin(null);
      reload();
    }
  };
  const remove = async (id: string, name: string) => {
    setBusy(true);
    const res = await attempt(removeCategoryBinAction(id));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setNotice({ kind: 'ok', text: `${name} no longer has a bin of its own.` });
      reload();
    }
  };

  let body: React.ReactNode;
  if (value === null) body = <p className="text-sm text-fg-muted" aria-busy="true">Loading…</p>;
  else if (!value.ok) body = <LoadFailed error={value.error} />;
  else if (value.data.lines.length === 0) body = <p className="text-sm text-fg-muted">No category has a bin here yet.</p>;
  else body = (
        <ul className="divide-y divide-line" aria-label="Category bins">
          {value.data.lines.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-semibold text-fg-strong">{l.categoryName}</span> <span className="text-fg-muted">goes to</span> <span className="font-mono">{l.binCode}</span></span>
              {may ? <InlineConfirm label={`Remove the bin of ${l.categoryName}`} action="Remove" confirm="Yes, remove it" busy={busy} onConfirm={() => void remove(l.id, l.categoryName)} /> : null}
            </li>
          ))}
        </ul>
  );
  return (
    <section className={`${cardClass} space-y-3`} aria-label="Bins for categories">
      <h3 className="text-sm font-bold text-fg-strong">Bin for a whole category</h3>
      <p className="text-sm text-fg-muted">
        A product with no bin of its own is put in its category&apos;s bin when it arrives, before the receiving bin is used.
      </p>
      <Message notice={notice} />
      {may ? (
        <form className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <ChoicePicker label="Category" source="stock-categories" choice={category} onChoice={setCategory} placeholder="Choose a category" required />
          <ChoicePicker label="Bin" source="stock-bins" filters={{ location: location.id }} choice={bin} onChoice={setBin} placeholder="Choose a bin" required />
          <button type="submit" className={primaryClass} disabled={busy || category === null || bin === null}>Set the bin</button>
        </form>
      ) : null}
      {body}
    </section>
  );
}
