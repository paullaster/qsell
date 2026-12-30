'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useId, useState } from 'react';
import { velocityApplyAction, velocityPreviewAction } from '@/server/domains/stock/bin-actions';
import { Field, Message, attempt, buttonClass, cardClass, fieldClass, primaryClass, type Notice } from '@/components/ui/screen-kit';

/**
 * Sets each product's sales speed (A, B or C) from how often it was picked, so put-away and slotting can use it. By default only
 * products with no speed yet are filled, so a speed someone chose is never replaced.
 */
export function VelocityCard() {
  const uid = useId();
  const [days, setDays] = useState('90');
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<{ a: number; b: number; c: number; products: number; since: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const look = async () => {
    setBusy(true);
    setNotice(null);
    const res = await attempt(velocityPreviewAction(Number(days)));
    setBusy(false);
    if (!res.ok) {
      setPreview(null);
      setNotice({ kind: 'error', text: res.error });
    } else setPreview({ ...res.data.counts, products: res.data.products, since: res.data.since });
  };
  const apply = async () => {
    setBusy(true);
    const res = await attempt(velocityApplyAction(Number(days), overwrite));
    setBusy(false);
    if (!res.ok) setNotice({ kind: 'error', text: res.error });
    else {
      setPreview(null);
      setNotice({ kind: 'ok', text: `${String(res.data.set)} product${res.data.set === 1 ? '' : 's'} given a sales speed${res.data.kept > 0 ? `; ${String(res.data.kept)} kept as they were` : ''}.` });
    }
  };

  return (
    <section className={`${cardClass} space-y-3`} aria-label="Sales speed">
      <h3 className="text-sm font-bold text-fg-strong">Sales speed from picks</h3>
      <p className="text-sm text-fg-muted">The products that make up the first 80% of picks are A, the next 15% are B, the rest C.</p>
      <Message notice={notice} />
      <div className="flex flex-wrap items-end gap-3">
        <Field id={`${uid}-days`} label="Look back (days)"><input id={`${uid}-days`} value={days} inputMode="numeric" onChange={(e) => { setDays(e.target.value); setPreview(null); }} className={`${fieldClass} w-28`} autoComplete="off" /></Field>
        <label className="flex min-h-10 items-center gap-2 text-sm text-fg"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />Replace speeds already set</label>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void look()}>See what it would give</button>
      </div>
      {preview === null ? null : (
        <LiveRegion as="div" className="space-y-2" kind="status">
          <p className="text-sm text-fg">Since {preview.since}: {String(preview.a)} fast (A), {String(preview.b)} steady (B), {String(preview.c)} slow (C), of {String(preview.products)} products.</p>
          <button type="button" className={primaryClass} disabled={busy} onClick={() => void apply()}>Set the sales speeds</button>
        </LiveRegion>
      )}
    </section>
  );
}
