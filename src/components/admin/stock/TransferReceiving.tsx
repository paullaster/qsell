'use client';

import { LiveRegion } from '@/components/feedback/LiveRegion';
import { useCallback, useEffect, useId, useState } from 'react';
import { arrivalSummaryAction, type TransferDetail } from '@/server/domains/stock/transfer-actions';
import { ChoicePicker } from '@/components/ui/autocomplete/ChoicePicker';
import { Field, attempt, cardClass, fieldClass, primaryClass } from '@/components/ui/screen-kit';
import { TransferLines } from './TransferLines';
import type { ArrivalSummary } from '@/server/domains/stock/transfer-lines-service';
import type { Choice } from '@/lib/payment-options';

const units = (n: string): string => Number(n).toLocaleString('en', { maximumFractionDigits: 3 });

/**
 * Receiving a transfer: every product that is still on its way is counted in a table that comes a page at a time, so a transfer of two
 * thousand products is received as easily as one of three. Everything arrives in full unless it is counted otherwise; the lines that
 * differ are one tap away; a pasted list or a scan counts many at once. Nothing is recorded until the person records it.
 */
export function TransferReceiving({ t, busy, onRecord }: { t: TransferDetail; busy: boolean; onRecord: (choice: 'leave' | 'write_off' | 'return_to_source', reason: string) => void }) {
  const uid = useId();
  const [summary, setSummary] = useState<ArrivalSummary | null>(null);
  const [tick, setTick] = useState(0);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [reason, setReason] = useState('');
  const counted = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let current = true;
    void attempt(arrivalSummaryAction(t.id)).then((res) => {
      if (current && res.ok) setSummary(res.data);
    });
    return () => {
      current = false;
    };
  }, [t.id, tick]);

  const settling = choice !== null && summary !== null && summary.short > 0;
  const settlingBack = settling && choice.id === 'return_to_source';
  let decision: 'leave' | 'write_off' | 'return_to_source' = 'leave';
  if (settling && choice.id === 'write_off') decision = 'write_off';
  else if (settlingBack) decision = 'return_to_source';
  const nothing = summary !== null && Number(summary.arriving) === 0 && !settling;

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-bold text-fg-strong">Count what arrived</h3>
      {summary === null ? null : (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-line bg-surface-sunken px-4 py-2.5 text-sm" aria-label="The whole count">
          <span>
            <span className="font-mono font-bold tabular-nums text-fg-strong">{summary.waiting.toLocaleString('en')}</span> {summary.waiting === 1 ? 'product' : 'products'} on the way
          </span>
          <span>
            <span className="font-mono font-bold tabular-nums text-fg-strong">{units(summary.arriving)}</span> of {units(summary.units)} units counted as arriving
          </span>
          {summary.short > 0 ? (
            <LiveRegion as="span" kind="status" className="font-medium text-amber-700">
              {summary.short.toLocaleString('en')} {summary.short === 1 ? 'product is' : 'products are'} short by {units(summary.shortUnits)} units
            </LiveRegion>
          ) : (
            <span className="text-fg-muted">Everything on its way is counted as arriving</span>
          )}
        </div>
      )}

      <TransferLines id={t.id} editable moved receiving from={{ id: t.fromLocation.id, label: t.fromLocation.name }} to={{ id: t.toLocation.id, label: t.toLocation.name }} onCounted={counted} />

      <section className={`${cardClass} space-y-3`} aria-label="Record what arrived">
        <h3 className="text-sm font-bold text-fg-strong">Record what arrived at {t.toLocation.name}</h3>
        {summary !== null && summary.short > 0 && t.may.ship ? (
          <div className="grid gap-3 md:grid-cols-2">
            <ChoicePicker label="What became of what is short" source="stock-transfer-settlements" choice={choice} onChoice={setChoice} placeholder="Leave it on its way for now" />
            {choice === null ? null : (
              <Field id={`${uid}-why`} label="Why" hint="Required. One reason covers every short product.">
                <input id={`${uid}-why`} value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} autoComplete="off" maxLength={300} />
              </Field>
            )}
          </div>
        ) : null}
        {summary !== null && summary.short > 0 && !t.may.ship ? <p className="text-sm text-fg-muted">What is short stays on its way until someone allowed to settle it deals with it.</p> : null}
        <button
          type="button"
          className={primaryClass}
          disabled={busy || summary === null || nothing}
          onClick={() => onRecord(decision, reason)}
        >
          {summary === null ? 'Record what arrived' : `Record ${units(summary.arriving)} units arriving`}
        </button>
      </section>
    </div>
  );
}
