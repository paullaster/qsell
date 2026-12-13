'use client';

import { useEffect, useId, useState } from 'react';
import { customerShelfLifeAction, saveCustomerShelfLifeAction } from '@/server/domains/stock/customer-shelf-life-actions';
import { shelfLifeWords, type ShelfLifeAsk } from '@/lib/customer-shelf-life';
import { attempt, buttonClass, fieldClass, Field } from '@/components/ui/screen-kit';

/**
 * The shortest shelf life this customer accepts on goods that are dated, as a share of the batch's life and/or a number of days.
 * Orders to them are filled from batches that qualify. Empty means any batch. Read after the card is drawn.
 */
export function CustomerShelfLifeField({ customerId, canEdit = true }: { customerId: string; canEdit?: boolean }) {
  const uid = useId();
  const [saved, setSaved] = useState<ShelfLifeAsk | null>(null);
  const [percent, setPercent] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void customerShelfLifeAction(customerId).then((r) => {
      if (!live || !r.ok) return;
      setSaved(r.data);
      setPercent(r.data.percent === null ? '' : String(r.data.percent));
      setDays(r.data.days === null ? '' : String(r.data.days));
    });
    return () => {
      live = false;
    };
  }, [customerId]);

  if (saved === null) return null;
  const save = async () => {
    setBusy(true);
    setProblem(null);
    const res = await attempt(saveCustomerShelfLifeAction(customerId, { percent, days }));
    setBusy(false);
    if (!res.ok) {
      setProblem(res.error);
      return;
    }
    setSaved(res.data);
  };
  const changed = percent !== (saved.percent === null ? '' : String(saved.percent)) || days !== (saved.days === null ? '' : String(saved.days));
  return (
    <div className="space-y-2" data-testid="customer-shelf-life">
      <p className="text-sm text-fg-muted">
        Shortest shelf life accepted: <span className="font-semibold text-fg-strong">{shelfLifeWords(saved) === '' ? 'any batch' : shelfLifeWords(saved)}</span>
      </p>
      {canEdit ? (
        <div className="flex flex-wrap items-end gap-3">
          <Field id={`${uid}-pct`} label="Share of life left (%)">
            <input id={`${uid}-pct`} value={percent} onChange={(e) => setPercent(e.target.value)} className={`${fieldClass} w-32`} inputMode="numeric" placeholder="Any" autoComplete="off" />
          </Field>
          <Field id={`${uid}-days`} label="Days left">
            <input id={`${uid}-days`} value={days} onChange={(e) => setDays(e.target.value)} className={`${fieldClass} w-32`} inputMode="numeric" placeholder="Any" autoComplete="off" />
          </Field>
          <button type="button" className={buttonClass} disabled={busy || !changed} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      ) : null}
      {problem === null ? null : <p role="alert" className="text-sm text-red-700">{problem}</p>}
    </div>
  );
}
